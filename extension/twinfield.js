// ================================
// Twinfield Auto Login
//
// Start: /start-twinfield-vanhier/ of /start-twinfield-kaaphoorn/ op GitHub Pages.
// De background haalt de gegevens op, logt uit en opent login.twinfield.com.
// Dit script doet daarna de stappen op de loginpagina's.
//
// Het script doet alleen iets als er een Twinfield-login loopt die via een
// startpagina is gestart. Elke stap wordt per login maar één keer uitgevoerd,
// zodat een fout wachtwoord of code nooit herhaald wordt ingevuld.
// ================================
(() => {
    const KEY = "twinfieldLogin";
    const MAX_DUUR_MS = 3 * 60 * 1000;
    const SITE = "/vanhier-chrome-sso-extensie";

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    // ---------- Startpagina's ----------
    if (location.hostname === "vanhier-accountants-adviseurs.github.io") {
        const routes = {
            [`${SITE}/start-twinfield-vanhier/`]: "vanhier",
            [`${SITE}/start-twinfield-kaaphoorn/`]: "kaaphoorn"
        };

        const omgeving = routes[location.pathname];
        if (!omgeving) return;

        console.log("Twinfield SSO: trigger endpoint geopend voor", omgeving);

        chrome.runtime.onMessage.addListener((message) => {
            if (message?.type !== "twinfield-fout") return;

            const status = document.getElementById("status");
            if (status) {
                status.textContent = `Inloggen mislukt: ${message.melding}`;
            }
        });

        chrome.runtime.sendMessage({ type: "start-twinfield-login", omgeving });
        return;
    }

    // ---------- Loginpagina's ----------
    async function getState() {
        const result = await chrome.storage.session.get(KEY);
        const state = result[KEY];

        if (!state) return null;

        if (Date.now() - state.gestartOp > MAX_DUUR_MS) {
            console.log("Twinfield SSO: login verlopen, gestopt");
            await chrome.storage.session.remove(KEY);
            return null;
        }

        return state;
    }

    // Geeft true als de stap nog niet gedaan is, en markeert hem als gedaan.
    async function claimStap(stap) {
        const state = await getState();
        if (!state) return false;

        state.gedaan = state.gedaan || {};
        if (state.gedaan[stap]) return false;

        state.gedaan[stap] = true;
        await chrome.storage.session.set({ [KEY]: state });
        return true;
    }

    async function stoppen() {
        await chrome.storage.session.remove(KEY);
    }

    // Op de pagina en zichtbaar. Knoppen mogen nog uit staan: die gaan
    // pas aan als het veld is ingevuld.
    function zichtbaar(element) {
        return !!element && element.getClientRects().length > 0;
    }

    // Wacht tot de knop aan staat (na het invullen) en klik dan.
    async function klikZodraActief(knop, naam, timeout = 5000) {
        const start = Date.now();

        while (knop.disabled || knop.getAttribute("aria-disabled") === "true") {
            if (Date.now() - start > timeout) {
                console.warn(`Twinfield SSO: knop "${naam}" blijft uitgeschakeld`);
                return false;
            }
            await sleep(100);
        }

        knop.click();
        return true;
    }

    // Waarde zetten op een manier die Angular-formulieren oppikken.
    function setInputValue(input, value) {
        input.focus();

        const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value"
        ).set;

        setter.call(input, value);

        input.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: value
        }));
        input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: value.slice(-1) }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        input.dispatchEvent(new Event("blur", { bubbles: true }));
    }

    let bezig = false;

    async function controleer() {
        if (bezig) return;
        bezig = true;

        try {
            await stap();
        } catch (error) {
            console.error("Twinfield SSO fout:", error);
        } finally {
            bezig = false;
        }
    }

    let geenLoginGemeld = false;

    async function stap() {
        const state = await getState();

        if (!state) {
            if (!geenLoginGemeld) {
                geenLoginGemeld = true;
                console.log("Twinfield SSO: geen lopende login (start via een startpagina)");
            }
            return;
        }

        // 1. login.twinfield.com: "Login met Wolters Kluwer Account"
        if (location.hostname === "login.twinfield.com") {
            const knop = document.querySelector(
                'a[href*="/auth/authentication/external"][href*="provider=AAA"]'
            );

            if (zichtbaar(knop) && await claimStap("wkKnop")) {
                console.log("Twinfield SSO: Wolters Kluwer-knop");
                knop.click();
            }
            return;
        }

        // 2. Gebruikersnaam + Volgende
        const username = document.getElementById("username");
        const volgende = document.getElementById("buttonContinue");

        if (zichtbaar(username) && zichtbaar(volgende)) {
            if (await claimStap("gebruikersnaam")) {
                console.log("Twinfield SSO: gebruikersnaam");
                setInputValue(username, state.username);
                await sleep(200);
                await klikZodraActief(volgende, "Volgende");
            }
            return;
        }

        // 3. Wachtwoord + Inloggen
        const wachtwoord = document.getElementById("inputPassword");
        const inloggen = document.getElementById("buttonLogin");

        if (zichtbaar(wachtwoord) && zichtbaar(inloggen)) {
            if (await claimStap("wachtwoord")) {
                console.log("Twinfield SSO: wachtwoord");
                setInputValue(wachtwoord, state.password);
                await sleep(200);
                await klikZodraActief(inloggen, "Inloggen");
            }
            return;
        }

        // 4. Omgeving kiezen
        const omgevingForm = document.getElementById("companySelect");

        if (omgevingForm) {
            const kaart = [...omgevingForm.querySelectorAll(".wk-card")]
                .find(card =>
                    card.querySelector("h4")?.textContent.trim().toUpperCase() ===
                    state.kaart.toUpperCase()
                );

            if (!kaart) {
                console.warn("Twinfield SSO: omgeving niet gevonden:", state.kaart);
                return;
            }

            if (await claimStap("omgeving")) {
                console.log("Twinfield SSO: omgeving", state.kaart);
                kaart.click();
            }
            return;
        }

        // 5. Authenticator-code + Doorgaan
        const codeInput = document.querySelector(
            'input[maxlength="6"][aria-describedby="helpBlock"]'
        );

        if (zichtbaar(codeInput)) {
            const doorgaan = [...document.querySelectorAll('button[type="submit"]')]
                .find(button => button.textContent.trim().startsWith("Doorgaan"));

            if (!doorgaan || !(await claimStap("code"))) return;

            console.log("Twinfield SSO: authenticator-code ophalen");

            const response = await chrome.runtime.sendMessage({ type: "get-twinfield-otp" });

            if (!response?.totpCode) {
                console.error("Twinfield SSO: geen code ontvangen, handmatig invullen");
                await stoppen();
                return;
            }

            setInputValue(codeInput, response.totpCode);
            await sleep(200);
            await klikZodraActief(doorgaan, "Doorgaan");

            // Klaar: gegevens direct weggooien.
            await stoppen();
        }
    }

    setInterval(controleer, 250);
    controleer();
})();
