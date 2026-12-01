/* Transição cinematográfica do olho ARGOS: lente recolhe, olho pisca e dá zoom-in atravessando a pupila. */
window.ArgosLoginTransition = {
    pending: null,
    play() {
        if (this.pending) return this.pending;
        const login = document.getElementById('login-container');
        if (!login || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return Promise.resolve();
        }
        this.pending = new Promise(resolve => {
            const wasInert = login.inert || false;
            login.inert = true;
            login.classList.remove('is-denied', 'is-trembling', 'is-eye-opening');

            // Fase 1: Lente recolhe e pálpebras fecham suavemente sobre o olho real
            login.classList.add('is-eye-closing');

            setTimeout(() => {
                // Fase 2: Pálpebras abrem revelando o olho completo e dando zoom-in pela pupila
                login.classList.remove('is-eye-closing');
                login.classList.add('is-eye-opening');
            }, 300);

            setTimeout(() => {
                login.inert = wasInert;
                resolve();
            }, 1080);
        }).finally(() => { this.pending = null; });
        return this.pending;
    }
};
