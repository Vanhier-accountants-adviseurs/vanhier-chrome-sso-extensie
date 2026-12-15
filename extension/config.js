const CONFIG = {
  tenantId: "790e3646-e472-40af-b3ee-1ce89d1472c3",
  clientId: "e4924501-b4c8-49e1-9d12-666be166d9b8",
  apiScope: "api://006444ab-f782-4202-a1c7-8fa48d5e0d52/access_as_user",
  graphScope: "https://graph.microsoft.com/User.Read",
  functionUrl: "https://vanhier-custom-sso-aughfmd8ebakazeq.westeurope-01.azurewebsites.net/api/GetChatGPTLogin",

  // Twinfield. clientId en twinfieldFunctionUrl worden ingevuld door azure-function/deploy.sh.
  // Elke omgeving heeft een eigen app-registratie, zodat het aanmeldlogboek in Entra laat zien
  // welke omgeving is gebruikt. "kaart" is de titel (h4) op de omgevingskeuze van Wolters Kluwer.
  twinfieldFunctionUrl: "https://func-vanhier-sso.azurewebsites.net/api/GetTwinfieldLogin",
  twinfieldOmgevingen: {
    vanhier: { clientId: "58f8ec8a-e44b-442f-add6-f5c3fef438fe", kaart: "VANHIERBV" },
    kaaphoorn: { clientId: "65769bcf-6e46-464c-afcf-c81ce79400f6", kaart: "KAAPHOORN" }
  }
};
