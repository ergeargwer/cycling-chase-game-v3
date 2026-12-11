// Renderer entry — no top-level await (see v2 index.ts: TLA + Pixi chunk
// circular imports deadlock production loads). bootstrap() is called once.
import { Game } from '../core/Game';

function bootstrap(): void {
  const game = new Game();
  game
    .init()
    .then(() => {
      const boot = document.getElementById('boot');
      if (boot) {
        boot.classList.add('hide');
        setTimeout(() => boot.remove(), 450);
      }
      (window as unknown as { __game: Game }).__game = game;
    })
    .catch((err: unknown) => {
      console.error('[bootstrap]', err);
      const boot = document.getElementById('boot');
      if (boot) {
        boot.innerHTML = `
          <div class="brand">SMART CYCLING</div>
          <div class="title">載入失敗</div>
          <div class="sub" style="letter-spacing:0.1em;max-width:80%;text-align:center;color:#f87171;margin-bottom:16px">
            ${String((err as Error)?.message || err)}
          </div>
          <button type="button" style="padding:10px 20px;border:0;border-radius:8px;background:#22d3ee;color:#06060f;font-weight:700;cursor:pointer"
            onclick="location.reload()">重新整理</button>
        `;
      }
    });
}

bootstrap();
