// FTMS BLE manager — reused from v2 src/main/ble-manager.ts (near-verbatim).
// ThinkRider XXPRO FTMS Service 0x1826. No resistance/grade control is
// written by this manager; sendTargetPower is the v2 ERG target write and
// is NOT called by the Phase 1 renderer.
import { EventEmitter } from 'events';

type NobleModule = typeof import('@abandonware/noble').default;
let noble: NobleModule | null = null;

async function getNoble(): Promise<NobleModule> {
  if (!noble) noble = (await import('@abandonware/noble')).default;
  return noble;
}

const FTMS_SERVICE = '1826';
const INDOOR_BIKE_DATA = '2ad2';
const CONTROL_POINT = '2ad9';
const HR_SERVICE = '180d';
const HR_MEASUREMENT = '2a37';

export interface BikeData {
  power: number;
  cadence: number;
  hr: number;
}

export class BleManager extends EventEmitter {
  private peripheral: any = null;
  private controlChar: any = null;
  private scanInFlight = false;
  private peripheralDisconnectHandler: (() => void) | null = null;
  connected = false;
  deviceName = '';
  currentPower = 0;
  currentCadence = 0;
  currentHr = 0;

  /** True while a scan is running (diagnostic / guard). */
  get isScanning(): boolean {
    return this.scanInFlight;
  }

  async scan(): Promise<void> {
    if (this.scanInFlight) throw new Error('掃描進行中，請稍候再試');
    if (this.connected) return; // already connected: nothing to scan for
    this.scanInFlight = true;
    const nobleMod = await getNoble();
    return new Promise((resolve, reject) => {
      let settled = false;
      // Phase 5: noble listeners are registered with `once` and removed on
      // every exit path, so repeated scans never accumulate listeners.
      const onStateChange = (state: string) => {
        if (state === 'poweredOn') nobleMod.startScanning([FTMS_SERVICE], false);
      };
      const cleanup = () => {
        clearTimeout(timeout);
        nobleMod.removeListener('stateChange', onStateChange);
        nobleMod.removeListener('discover', onDiscover);
        try {
          nobleMod.stopScanning();
        } catch {
          // Already stopped; not an error.
        }
        this.scanInFlight = false;
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const succeed = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const timeout = setTimeout(() => {
        fail(new Error('找不到 FTMS 裝置，請確認 ThinkRider XXPRO 已開機'));
      }, 10000);
      const onDiscover = async (peripheral: any) => {
        const name = (peripheral.advertisement.localName || '').toUpperCase();
        const isFTMS = peripheral.advertisement.serviceUuids?.includes(FTMS_SERVICE);
        const isThinkRider = name.includes('THINKRIDER') || name.includes('XXPRO');
        if (!isFTMS && !isThinkRider) return;
        this.peripheral = peripheral;
        this.peripheralDisconnectHandler = () => {
          this.connected = false;
          this.emit('disconnect', '裝置已斷線');
        };
        peripheral.on('disconnect', this.peripheralDisconnectHandler);
        try {
          await this._connect(peripheral);
          succeed();
        } catch (e) {
          fail(e as Error);
        }
      };
      nobleMod.on('stateChange', onStateChange);
      nobleMod.on('discover', onDiscover);
      if (nobleMod.state === 'poweredOn') nobleMod.startScanning([FTMS_SERVICE], false);
    });
  }

  private async _connect(peripheral: any): Promise<void> {
    await new Promise<void>((res, rej) => {
      peripheral.connect((err: any) => (err ? rej(err) : res()));
    });
    this.deviceName = peripheral.advertisement.localName || peripheral.address;
    const { characteristics } = await new Promise<any>((res, rej) => {
      peripheral.discoverSomeServicesAndCharacteristics(
        [FTMS_SERVICE, HR_SERVICE],
        [INDOOR_BIKE_DATA, CONTROL_POINT, HR_MEASUREMENT],
        (err: any, _: any, chars: any[]) => (err ? rej(err) : res({ characteristics: chars })),
      );
    });
    for (const char of characteristics) {
      const uuid = char.uuid;
      if (uuid === INDOOR_BIKE_DATA) {
        char.on('data', (data: Buffer) => this._parseBikeData(data));
        await new Promise<void>((res) => char.subscribe(() => res()));
      }
      if (uuid === CONTROL_POINT) {
        this.controlChar = char;
        await new Promise<void>((res) => {
          char.write(Buffer.from([0x00]), true, () => res());
        });
      }
      if (uuid === HR_MEASUREMENT) {
        char.on('data', (data: Buffer) => this._parseHr(data));
        await new Promise<void>((res) => char.subscribe(() => res()));
      }
    }
    this.connected = true;
    this.emit('connect', this.deviceName);
  }

  sendTargetPower(watts: number): void {
    if (!this.controlChar || !this.connected) return;
    const buf = Buffer.alloc(3);
    buf[0] = 0x05;
    buf.writeInt16LE(watts, 1);
    this.controlChar.write(buf, true, () => {});
  }

  disconnect(): void {
    if (this.peripheral) {
      if (this.peripheralDisconnectHandler) {
        try {
          this.peripheral.removeListener('disconnect', this.peripheralDisconnectHandler);
        } catch {
          // Already removed; not an error.
        }
        this.peripheralDisconnectHandler = null;
      }
      this.peripheral.disconnect();
    }
    this.controlChar = null;
    this.connected = false;
  }

  private _parseBikeData(data: Buffer): void {
    if (data.length < 3) return;
    const flags = data.readUInt16LE(0);
    let offset = 2;
    if (!(flags & 0x0001)) offset += 2;
    if (flags & 0x0002) offset += 2;
    if (flags & 0x0004) {
      if (offset + 2 <= data.length) this.currentCadence = data.readUInt16LE(offset) >> 1;
      offset += 2;
    }
    if (flags & 0x0008) offset += 2;
    if (flags & 0x0010) offset += 3;
    if (flags & 0x0020) offset += 2;
    if (flags & 0x0040) {
      if (offset + 2 <= data.length) this.currentPower = Math.max(0, data.readInt16LE(offset));
      offset += 2;
    }
    this.emit('data', { power: this.currentPower, cadence: this.currentCadence, hr: this.currentHr } as BikeData);
  }

  private _parseHr(data: Buffer): void {
    const flags = data[0];
    this.currentHr = flags & 0x01 ? data.readUInt16LE(1) : data[1];
  }
}
