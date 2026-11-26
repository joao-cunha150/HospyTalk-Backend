// Inicializa o Swagger UI com a especificação servida pelo próprio backend (mesma origem: funciona local e no Render).
window.ui = SwaggerUIBundle({
  url: "/api-docs/openapi.json",
  dom_id: "#swagger-ui",
  deepLinking: true,
  docExpansion: "list",
  defaultModelsExpandDepth: 0,
  displayRequestDuration: true,
  tryItOutEnabled: false,
  persistAuthorization: false, // o token não fica guardado no navegador depois de fechar a página
  // Sem ordenação automática: categorias e rotas aparecem na ordem lógica definida em src/openapi.js.
});
