/**
 * Testes E2E: Animações da Tela de Login ARGOS (Órbita HUD, Pulso, Olho e Transição)
 * Garante que a tela de login permanece animada mesmo quando o SO reporta prefers-reduced-motion: reduce,
 * que os rótulos orbitais permanecem na horizontal durante a rotação, e que interações de erro/transição funcionam.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

function resolvePlaywright() {
    const candidates = [
        'playwright',
        path.join(process.env.APPDATA || '', 'npm/node_modules/@playwright/cli/node_modules/playwright')
    ];
    for (const candidate of candidates) {
        try {
            return require(candidate);
        } catch (_) {}
    }
    throw new Error('Playwright não encontrado.');
}

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4'
};

function startStaticServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
            const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
            const filePath = path.resolve(rootDir, relPath);
            if (!filePath.startsWith(path.resolve(rootDir))) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }
            fs.readFile(filePath, (err, content) => {
                if (err) {
                    res.writeHead(404);
                    res.end('Not Found');
                    return;
                }
                const ext = path.extname(filePath).toLowerCase();
                res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
                res.end(content);
            });
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

(async () => {
    const { chromium } = resolvePlaywright();
    const publicDir = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357');
    const { server, baseUrl } = await startStaticServer(publicDir);

    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });

        // Bloqueia chamadas externas para isolar o teste da tela de login
        await page.route('**/*', route => {
            const u = new URL(route.request().url());
            if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
                return route.abort();
            }
            return route.continue();
        });

        // Simula o cenário real observado no Windows do usuário (prefers-reduced-motion: reduce)
        await page.emulateMedia({ reducedMotion: 'reduce' });

        await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => {
            localStorage.removeItem('argos_user');
            sessionStorage.removeItem('argos_user');
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('#login-container').waitFor({ state: 'visible' });

        // 1. Verificar que os elementos animados do HUD e do olho estão com animação ativa mesmo em reduced-motion
        const initial = await page.evaluate(() => {
            const selectors = [
                '.hud-ring-outer',
                '.hud-ring-mid',
                '.hud-ring-inner',
                '.hud-labels-orbit',
                '.hud-label-upright',
                '.heart-pulse',
                '.eye-photo'
            ];
            const out = {};
            for (const sel of selectors) {
                const el = document.querySelector('#login-container ' + sel);
                const cs = el ? getComputedStyle(el) : null;
                out[sel] = cs ? {
                    animationName: cs.animationName,
                    animationPlayState: cs.animationPlayState,
                    transform: cs.transform,
                    opacity: cs.opacity
                } : null;
            }
            return out;
        });

        for (const [sel, info] of Object.entries(initial)) {
            assert(info, `Elemento ${sel} não encontrado`);
            assert.notStrictEqual(info.animationName, 'none', `${sel} não deve ter animation: none mesmo com prefers-reduced-motion: reduce`);
            assert.strictEqual(info.animationPlayState, 'running', `${sel} deve estar com animação rodando`);
        }

        // 2. Verificar movimento real após 1.2s (matriz transform e/ou opacidade realmente mudam)
        await page.waitForTimeout(1200);
        const after = await page.evaluate(() => {
            const out = {};
            for (const sel of ['.hud-ring-outer', '.hud-ring-mid', '.hud-labels-orbit', '.hud-label-upright', '.eye-photo']) {
                const el = document.querySelector('#login-container ' + sel);
                const cs = getComputedStyle(el);
                out[sel] = { transform: cs.transform, opacity: cs.opacity };
            }
            // Verifica que o rótulo orbital permanece horizontal na tela (ângulo líquido ~ 0°)
            const labelEl = document.querySelector('#login-container .hud-label-upright text');
            const ctm = labelEl ? labelEl.getScreenCTM() : null;
            out.labelAngleDeg = ctm ? Math.atan2(ctm.b, ctm.a) * (180 / Math.PI) : null;
            return out;
        });

        for (const sel of ['.hud-ring-outer', '.hud-ring-mid', '.hud-labels-orbit', '.hud-label-upright']) {
            assert.notStrictEqual(after[sel].transform, initial[sel].transform, `${sel} deve mudar transform ao longo do tempo (órbita ativa)`);
        }
        assert(Math.abs(after.labelAngleDeg) < 0.5, `Rótulo orbital deve permanecer horizontal (~0°), atual: ${after.labelAngleDeg}`);

        // 3. Verificar que a transição do olho ao autenticar executa (não retorna em 0ms)
        const transitionResult = await page.evaluate(async () => {
            const start = performance.now();
            const promise = window.ArgosLoginTransition.play();
            await new Promise(r => setTimeout(r, 80));
            const closingActive = document.getElementById('login-container').classList.contains('is-eye-closing');
            await promise;
            return { elapsed: performance.now() - start, closingActive };
        });
        assert(transitionResult.closingActive, 'ArgosLoginTransition.play() deve ativar is-eye-closing');
        assert(transitionResult.elapsed >= 900, `ArgosLoginTransition.play() não deve pular animação (${transitionResult.elapsed}ms)`);

        // 4. Resetar estado visual e validar toggle de visibilidade da senha e preservação do botão após erro Supabase
        await page.evaluate(() => {
            window.LoginModule.showLoginUI();
        });
        const toggleBtn = page.locator('#toggle-password-visibility');
        await toggleBtn.click();
        assert.strictEqual(await page.locator('#login-password').getAttribute('type'), 'text');
        assert.strictEqual(await toggleBtn.getAttribute('aria-pressed'), 'true');
        await toggleBtn.click();
        assert.strictEqual(await page.locator('#login-password').getAttribute('type'), 'password');

        // Simular falha de conexão Supabase e verificar que o botão preserva o SVG original
        await page.evaluate(() => {
            window.SupabaseConfig = { isConnected: () => true };
            window.SupabaseService = {
                authLogin: async () => ({ success: false, message: 'Falha simulada' }),
                logAction: async () => {}
            };
        });
        await page.locator('#login-username').fill('airton');
        await page.locator('#login-password').fill('Teste123!');
        await page.locator('#btn-login-submit').click();
        await page.locator('#login-error-msg').waitFor({ state: 'visible' });
        const hasSubmitSvg = await page.locator('#btn-login-submit svg').count();
        assert.strictEqual(hasSubmitSvg, 1, 'Botão de login deve preservar seu SVG de seta após erro');

        console.log('✅ Todos os testes E2E da tela de login passaram!');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(err => {
    console.error('❌ Falha no teste de animações do login:', err);
    process.exit(1);
});
