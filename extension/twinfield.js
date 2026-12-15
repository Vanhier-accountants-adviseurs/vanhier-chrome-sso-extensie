// ================================
// Twinfield Auto Login (content script)
//
// 1. Op de startpagina's: brug tussen de pagina (ontwerp, voortgang) en de
//    service worker (twinfield-background.js).
// 2. Op de loginpagina's: voert de stappen uit, maar alleen in het
//    achtergrondtabblad dat de service worker voor deze login heeft geopend.
//    Elke stap wordt bij de service worker "geclaimd", zodat hij maar één keer
//    gebeurt, en de gegevens komen pas op het moment dat ze nodig zijn.
// ================================
(() => {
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

        document.addEventListener("vanhier-twinfield-actie", (event) => {
            chrome.runtime.sendMessage({ type: "twinfield-actie", actie: event.detail });
        });

        document.documentElement.dataset.vanhierExtensie = "1";
        naarPagina({ extensie: true });

        chrome.runtime.sendMessage({ type: "start-twinfield-login", omgeving });
        return;
    }

    // ---------- Loginpagina's ----------
    async function actief() {
        try {
            return await chrome.runtime.sendMessage({ type: "twinfield-actief" });
        } catch {
            return { actief: false };
        }
    }

    async function claim(stap) {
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

    async function invullenEnKlikken(stap, input, knop, naam) {
        const antwoord = await claim(stap);
        if (!antwoord?.ok || !antwoord.waarde) return;

        console.log(`Twinfield SSO: ${stap}`);
        setInputValue(input, antwoord.waarde);
        await sleep(200);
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

    setInterval(controleer, 400);
    controleer();
})();
