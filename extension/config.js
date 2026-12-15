const CONFIG = {
  tenantId: "790e3646-e472-40af-b3ee-1ce89d1472c3",
  clientId: "e4924501-b4c8-49e1-9d12-666be166d9b8",
  apiScope: "api://006444ab-f782-4202-a1c7-8fa48d5e0d52/access_as_user",
  graphScope: "https://graph.microsoft.com/User.Read",
  functionUrl: "https://vanhier-custom-sso-aughfmd8ebakazeq.westeurope-01.azurewebsites.net/api/GetChatGPTLogin",
  twinfieldFunctionUrl: "https://vanhier-custom-sso-aughfmd8ebakazeq.westeurope-01.azurewebsites.net/api/GetTwinfieldLogin",

  // Omgeving per startpagina. "kaart" is de titel (h4) op de omgevingskeuze van Wolters Kluwer.
  twinfieldOmgevingen: {
    vanhier: { kaart: "VANHIERBV" },
    kaaphoorn: { kaart: "KAAPHOORN" }
  }
};
