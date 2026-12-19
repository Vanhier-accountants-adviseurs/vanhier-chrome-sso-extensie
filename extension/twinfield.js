// ================================
// Twinfield Auto Login (content script)
//
// 1. Op de startpagina's: brug tussen de pagina (ontwerp, status) en de
//    service worker (twinfield-background.js).
// 2. Op de loginpagina's: voert de stappen uit, maar alleen in het tabblad
//    waarin de login vanaf de startpagina is gestart.
//    Elke stap wordt bij de service worker "geclaimd", zodat hij maar één keer
//    gebeurt, en de gegevens komen pas op het moment dat ze nodig zijn.
// ================================
(() => {
    const SITE = "/vanhier-chrome-sso-extensie";

    // ---------- Startpagina's ----------
    if (location.hostname === "vanhier-accountants-adviseurs.github.io") {
        const routes = {
            [`${SITE}/start-twinfield-vanhier/`]: "vanhier",
            [`${SITE}/start-twinfield-kaaphoorn/`]: "kaaphoorn"
        };

        const omgeving = routes[location.pathname];
        if (!omgeving) return;

        console.log("Twinfield SSO: startpagina geopend voor", omgeving);

        // Naar de pagina: JSON-tekst, zodat het tussen extensie en pagina goed overkomt.
        const naarPagina = (status) => {
            document.dispatchEvent(new CustomEvent("vanhier-twinfield-status", {
                detail: JSON.stringify(status)
            }));
        };

        chrome.runtime.onMessage.addListener((message) => {
            if (message?.type === "twinfield-status") {
                const { type, ...status } = message;
                naarPagina(status);
            }
        });

        // Formulier op de startpagina: gegevens doorsturen naar de service worker.
        document.addEventListener("vanhier-twinfield-gegevens", (event) => {
            let gegevens;
            try { gegevens = JSON.parse(event.detail); } catch { return; }
            chrome.runtime.sendMessage({ type: "twinfield-gegevens-opslaan", omgeving, gegevens });
        });

        document.documentElement.dataset.vanhierExtensie = "1";
        naarPagina({ extensie: true });

        const wijzigen = new URLSearchParams(location.search).has("wijzigen");
        chrome.runtime.sendMessage({
            type: wijzigen ? "twinfield-wijzigen" : "start-twinfield-login",
            omgeving
        });
        return;
    }

    // ---------- Loginpagina's ----------
    //
    // Snelheid: dit script reageert direct op wijzigingen in de pagina
    // (MutationObserver) en wacht nergens met vaste tijden. Een interval van
    // 1 seconde blijft alleen als vangnet.

    let actiefCache = null;
    let actiefGevraagdOp = 0;

    async function actief() {
        if (actiefCache?.actief) return actiefCache;

        // Niet actief: hooguit eens per seconde opnieuw vragen.
        if (actiefCache && Date.now() - actiefGevraagdOp < 1000) return actiefCache;
        actiefGevraagdOp = Date.now();

        try {
            actiefCache = await chrome.runtime.sendMessage({ type: "twinfield-actief" });
        } catch {
            actiefCache = { actief: false };
        }

        return actiefCache;
    }

    // Stappen die op deze pagina al zijn gevraagd, zodat er niet bij elke
    // wijziging in de pagina opnieuw een bericht naar de service worker gaat.
    const geclaimd = new Set();

    async function claim(stap) {
        if (geclaimd.has(stap)) return { ok: false };
        geclaimd.add(stap);

        try {
            return await chrome.runtime.sendMessage({ type: "twinfield-claim", stap });
        } catch {
            return { ok: false };
        }
    }

    // Op de pagina en zichtbaar. Knoppen mogen nog uit staan: die gaan pas
    // aan als het veld is ingevuld.
    function zichtbaar(element) {
        return !!element && element.getClientRects().length > 0;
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

    const uitgeschakeld = (knop) =>
        knop.disabled || knop.getAttribute("aria-disabled") === "true";

    // Klik zodra de knop aan staat. Meestal is dat direct na het invullen;
    // anders reageren op de wijziging van de knop (max. 5 seconden).
    function klikZodraActief(knop, naam, timeout = 5000) {
        if (!uitgeschakeld(knop)) {
            knop.click();
            return Promise.resolve(true);
        }

        return new Promise(resolve => {
            const klaar = (gelukt) => {
                observer.disconnect();
                clearTimeout(timer);
                if (gelukt) knop.click();
                else console.warn(`Twinfield SSO: knop "${naam}" blijft uitgeschakeld`);
                resolve(gelukt);
            };

            const observer = new MutationObserver(() => {
                if (!uitgeschakeld(knop)) klaar(true);
            });
            observer.observe(knop, { attributes: true });

            const timer = setTimeout(() => klaar(!uitgeschakeld(knop)), timeout);
        });
    }

    async function invullenEnKlikken(stap, input, knop, naam) {
        const antwoord = await claim(stap);

        // Geen authenticator-sleutel ingesteld: de gebruiker vult de code zelf in.
        if (antwoord?.ok && antwoord.handmatig) {
            console.log(`Twinfield SSO: ${stap} handmatig invullen`);
            input.focus();
            return;
        }

        if (!antwoord?.ok || !antwoord.waarde) return;

        console.log(`Twinfield SSO: ${stap}`);
        setInputValue(input, antwoord.waarde);
        await klikZodraActief(knop, naam);
    }

    async function stap() {
        const status = await actief();
        if (!status?.actief) return;

        // 1. login.twinfield.com: "Login met Wolters Kluwer Account"
        if (location.hostname === "login.twinfield.com") {
            const knop = document.querySelector(
                'a[href*="/auth/authentication/external"][href*="provider=AAA"]'
            );

            if (zichtbaar(knop) && (await claim("wkKnop"))?.ok) {
                console.log("Twinfield SSO: Wolters Kluwer-knop");
                knop.click();
            }
            return;
        }

        // 2. Gebruikersnaam + Volgende
        const username = document.getElementById("username");
        const volgende = document.getElementById("buttonContinue");

        if (zichtbaar(username) && zichtbaar(volgende)) {
            await invullenEnKlikken("gebruikersnaam", username, volgende, "Volgende");
            return;
        }

        // 3. Wachtwoord + Inloggen
        const wachtwoord = document.getElementById("inputPassword");
        const inloggen = document.getElementById("buttonLogin");

        if (zichtbaar(wachtwoord) && zichtbaar(inloggen)) {
            await invullenEnKlikken("wachtwoord", wachtwoord, inloggen, "Inloggen");
            return;
        }

        // 4. Omgeving kiezen
        const omgevingForm = document.getElementById("companySelect");

        if (omgevingForm) {
            const kaart = [...omgevingForm.querySelectorAll(".wk-card")]
                .find(card =>
                    card.querySelector("h4")?.textContent.trim().toUpperCase() ===
                    status.kaart.toUpperCase()
                );

            if (!kaart) {
                console.warn("Twinfield SSO: omgeving niet gevonden:", status.kaart);
                return;
            }

            if ((await claim("omgeving"))?.ok) {
                console.log("Twinfield SSO: omgeving", status.kaart);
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

            if (doorgaan) {
                await invullenEnKlikken("code", codeInput, doorgaan, "Doorgaan");
            }
        }
    }

    let bezig = false;
    let nogmaals = false;

    async function controleer() {
        if (bezig) {
            nogmaals = true;
            return;
        }

        bezig = true;

        try {
            do {
                nogmaals = false;
                await stap();
            } while (nogmaals);
        } catch (error) {
            console.error("Twinfield SSO fout:", error);
        } finally {
            bezig = false;
        }
    }

    new MutationObserver(controleer).observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "style", "class", "hidden"]
    });

    // Vangnet, voor het geval een wijziging niet als mutatie binnenkomt.
    setInterval(controleer, 1000);
    controleer();
})();
