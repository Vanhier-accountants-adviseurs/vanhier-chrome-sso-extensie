// ================================
// Existing Vanhier SSO
// ================================

// Visma Connect - Nmbrs Accounting
if (location.hostname === "connect.visma.com") {
    if (
        location.href.includes("accounting.nmbrs.nl") ||
        location.href.includes("accounting.nmbrs.com") ||
        location.href.includes("nmbrsaccounting")
    ) {
        console.log("Visma: Nmbrs-login gedetecteerd");

        function startMicrosoftLogin() {
            const form = document.getElementById("form-provider-microsoft");
            const button = document.getElementById("microsoft-external-auth-button");

            if (form) {
                console.log("Visma: Microsoft-formulier gevonden");
                form.requestSubmit();
                return true;
            }

            if (button) {
                console.log("Visma: Microsoft-knop gevonden");
                button.click();
                return true;
            }

            return false;
        }

        if (!startMicrosoftLogin()) {
            console.log("Visma: Microsoft-formulier nog niet gevonden");

            const observer = new MutationObserver(() => {
                if (startMicrosoftLogin()) {
                    observer.disconnect();
                }
            });

            observer.observe(document.documentElement, {
                childList: true,
                subtree: true
            });
        }
    }
}

// Visma Connect - Nmbrs Payroll
if (location.hostname === "connect.visma.com") {
    if (location.href.includes("payroll.nmbrs.com") || location.href.includes("corebff.nmbrsapp.com")) {
        console.log("Visma: Nmbrs-login gedetecteerd");

        function startMicrosoftLogin() {
            const form = document.getElementById("form-provider-microsoft");

            if (form) {
                console.log("Visma: Microsoft-formulier gevonden");
                form.requestSubmit();
                return true;
            }

            return false;
        }

        if (!startMicrosoftLogin()) {
            console.log("Visma: Microsoft-formulier nog niet gevonden");

            const observer = new MutationObserver(() => {
                if (startMicrosoftLogin()) {
                    observer.disconnect();
                }
            });

            observer.observe(document.documentElement, {
                childList: true,
                subtree: true
            });
        }
    }
}

// Payt
if (location.hostname === "app.paytsoftware.com") {
    function klikMicrosoftPayt() {
        const button = [...document.querySelectorAll("button")]
            .find(b => b.textContent.trim() === "Microsoft");

        if (button) {
            console.log("Payt: Microsoft-knop gevonden");
            button.click();
            return true;
        }

        return false;
    }

    if (!klikMicrosoftPayt()) {
        const observer = new MutationObserver(() => {
            if (klikMicrosoftPayt()) {
                observer.disconnect();
            }
        });

        observer.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }
}

// Nmbrs Reporting
if (location.hostname === "auth.reporting.nmbrs.com") {
    function klikMicrosoftNmbrsReporting() {
        const link = document.querySelector('[data-testid="microsoft-authenticate-link"]');

        if (link) {
            console.log("Nmbrs Reporting: Microsoft-link gevonden");
            link.click();
            return true;
        }

        return false;
    }

    if (!klikMicrosoftNmbrsReporting()) {
        const observer = new MutationObserver(() => {
            if (klikMicrosoftNmbrsReporting()) {
                observer.disconnect();
            }
        });

        observer.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }
}

// Hyarchis (Kaap Hoorn)
// De app wisselt zelf van pagina (zonder herladen), dus het script draait op
// het hele domein en let op wanneer /webfind/login in beeld is. De eerste klik
// kan te vroeg zijn (knop staat er al, maar doet nog niets); daarom maximaal
// 3 pogingen met 1,5 seconde ertussen, zolang de knop er nog staat.
if (location.hostname === "kaaphoor.hyarchis.com") {
    let hyarchisPogingen = 0;
    let hyarchisLaatsteKlik = 0;

    function controleerHyarchis() {
        if (!location.pathname.startsWith("/webfind/login")) {
            hyarchisPogingen = 0;
            return;
        }

        const button = document.querySelector('[data-test-id="login-button"]');
        if (!button || button.disabled) return;
        if (hyarchisPogingen >= 3 || Date.now() - hyarchisLaatsteKlik < 1500) return;

        hyarchisPogingen++;
        hyarchisLaatsteKlik = Date.now();
        console.log(`Hyarchis: login-knop klikken (poging ${hyarchisPogingen})`);
        button.click();
    }

    new MutationObserver(controleerHyarchis).observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled"]
    });

    setInterval(controleerHyarchis, 500);
    controleerHyarchis();
}

// MochaDocs
if (location.hostname === "auth2.mochadocs.com") {
    (async function initMochaDocsLogin() {
        let email;

        try {
            const response = await chrome.runtime.sendMessage({ type: "get-mochadocs-email" });
            email = response?.email;
        } catch (error) {
            console.error("MochaDocs: kon e-mailadres niet ophalen:", error);
        }

        if (!email) {
            console.log("MochaDocs: geen ingelogde Microsoft-gebruiker gevonden, auto-login overgeslagen");
            return;
        }

        function vulMochaDocsLoginIn() {
            const input = document.getElementById("username");
            const button = document.querySelector('button[name="login"][type="submit"]');

            if (input && button) {
                console.log("MochaDocs: login-formulier gevonden");

                input.value = email;
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.dispatchEvent(new Event("change", { bubbles: true }));

                button.click();
                return true;
            }

            return false;
        }

        if (!vulMochaDocsLoginIn()) {
            const observer = new MutationObserver(() => {
                if (vulMochaDocsLoginIn()) {
                    observer.disconnect();
                }
            });

            observer.observe(document.documentElement, {
                childList: true,
                subtree: true
            });
        }
    })();
}

// ================================
// ChatGPT Auto Login trigger page
// ================================
if (
    location.hostname === "vanhier-accountants-adviseurs.github.io" &&
    location.pathname === "/vanhier-chrome-sso-extensie/start-chatgpt/"
) {
    console.log("ChatGPT SSO: trigger endpoint geopend");
    chrome.runtime.sendMessage({ type: "start-chatgpt-login" });
}

// ================================
// ChatGPT login flow
// ================================

let handledRoute = "";

const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms));

function setInputValue(input, value) {
    input.focus();

    const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
    ).set;

    setter.call(input, value);

    input.dispatchEvent(
        new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: value
        })
    );

    input.dispatchEvent(
        new Event("change", { bubbles: true })
    );
}

async function waitFor(selector, timeout = 10000) {
    const start = Date.now();

    while (Date.now() - start < timeout) {
        const element = document.querySelector(selector);

        if (element) {
            return element;
        }

        await sleep(50);
    }

    return null;
}

async function getLoginData() {
    const result = await chrome.storage.session.get("chatgptLoginData");
    return result.chatgptLoginData || null;
}

async function handleRoute() {
    const path = location.pathname;

    if (
        location.hostname === "chatgpt.com" &&
        !path.startsWith("/auth/")
    ) {
        if (handledRoute !== "logged-in") {
            handledRoute = "logged-in";
            await focusChatGPT();
            await chrome.storage.session.remove("chatgptLoginData");
        }
        return;
    }

    if (path === "/auth/login") {
        if (handledRoute === path) return;
        handledRoute = path;

        const data = await getLoginData();
        if (!data) return;

        const emailInput = await waitFor(
            'input[type="email"], input[name="email"]'
        );

        if (!emailInput) {
            handledRoute = "";
            return;
        }

        setInputValue(emailInput, data.email);

        const button = await waitFor('button[type="submit"]');

        if (button) {
            await sleep(150);
            button.click();
        }

        return;
    }

    if (path === "/log-in/password") {
        if (handledRoute === path) return;
        handledRoute = path;

        const data = await getLoginData();
        if (!data) return;

        const passwordInput = await waitFor(
            'input[type="password"], input[name="password"]'
        );

        if (!passwordInput) {
            handledRoute = "";
            return;
        }

        setInputValue(passwordInput, data.password);

        const button = await waitFor(
            'button[name="intent"][value="validate"]'
        );

        if (button) {
            await sleep(150);
            button.click();
        }

        return;
    }

    if (path.startsWith("/mfa-challenge/")) {
        if (handledRoute === path) return;
        handledRoute = path;

        const data = await getLoginData();
        if (!data) return;

        const codeInput = await waitFor('input[name="code"]');

        if (!codeInput) {
            handledRoute = "";
            return;
        }

        setInputValue(codeInput, data.totpCode);

        const verifyButton = await waitFor(
            'button[name="intent"][value="verify"]'
        );

        if (verifyButton) {
            await sleep(200);
            verifyButton.click();
        }

        return;
    }
}

async function focusChatGPT() {
    const editor = await waitFor(
        '#prompt-textarea[contenteditable="true"]',
        15000
    );

    if (!editor) return;

    editor.focus();

    const selection = window.getSelection();
    const range = document.createRange();

    range.selectNodeContents(editor);
    range.collapse(false);

    selection.removeAllRanges();
    selection.addRange(range);
}

if (
    location.hostname === "chatgpt.com" ||
    location.hostname === "auth.openai.com"
) {
    setInterval(handleRoute, 100);
    handleRoute();
}
