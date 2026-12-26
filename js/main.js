/* =====================================================================
   Entry point: composes the mixins into the single Alpine root component.
   Load order (index.html): util → pricing → server → core → engine → domain → ext → wallets → accounting → reports → features → modules → registry → main → alpine
   ===================================================================== */
function erpApp() {
    const app = U.compose(window.CoreMixin, window.EngineMixin, window.DomainMixin, window.ExtMixin, window.WalletMixin, window.AccountingMixin, window.ReportsMixin, window.FeaturesMixin, window.ModulesMixin, window.RegistryMixin, {
        U,
        init() {
            this.actions = this.buildActions();
            this.initEngine();
            this.initCore();
            this.initFeatures();
            this.registerShortcuts();
            this.registerServiceWorker();
            if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.fitMenus());
        },
        registerShortcuts() {
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (this.pinAsk.open) { this.cancelPin(); return; }
                    if (this.alertsOpen) { this.alertsOpen = false; return; }
                    if (this.dialog) { this.dialog === 'scanner' ? this.closeScanner() : this.closeDialog(); return; }
                    if (this.searchPanelOpen) { this.searchPanelOpen = false; return; }
                }
                const tag = (e.target.tagName || '').toLowerCase();
                const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
                if (!this.isLoggedIn || typing || this.dialog) return;
                if (e.key === '/' && this.ca && this.cs) { e.preventDefault(); const el = document.querySelector('.o-searchview input'); if (el) el.focus(); }
                if (e.altKey && (e.key === 'h' || e.key === 'ا')) { e.preventDefault(); this.goHome(); }
                if (e.altKey && (e.key === 'c' || e.key === 'ؤ') && this.ca && this.ca.create) { e.preventDefault(); this.createRecord(); }
            });
        },
        registerServiceWorker() {
            if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
            // a new version took over: reload once so the page and its code match
            const hadController = !!navigator.serviceWorker.controller;
            let reloading = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (!hadController || reloading) return;
                reloading = true; location.reload();
            });
            navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
                reg.update().catch(() => { });
                reg.addEventListener('updatefound', () => {
                    const w = reg.installing;
                    if (!w) return;
                    w.addEventListener('statechange', () => {
                        if (w.state === 'installed' && navigator.serviceWorker.controller) {
                            this.updateReady = true;
                        }
                    });
                });
            }).catch(() => { });
        },
        updateReady: false,
        applyUpdate() { location.reload(); }
    });
    return app;
}
window.erpApp = erpApp;
