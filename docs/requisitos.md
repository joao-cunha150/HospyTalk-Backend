# Requisitos

## Pesquisa configurável e acesso

Há uma pergunta geral única, obrigatória, de **1 a 10** e **sempre a última**, administrada **somente** pelo Admin Total, e ninguém pode removê-la, desativá-la ou torná-la opcional. As perguntas específicas pertencem a um único setor: o **Admin Total administra as de qualquer setor** e o **Gestor, somente as do setor vinculado** (a geral ele só consulta). Não existem perguntas compartilhadas nem títulos duplicados no mesmo setor. A API é documentada em `/api-docs` (OpenAPI/Swagger). A pesquisa é progressiva, bloqueia obrigatórias e permite pular opcionais; cada resposta preserva um snapshot da pergunta.

Personas: Maria Aparecida (62), acompanhante com pouca familiaridade digital, precisa de letras grandes e resposta rápida; e Juliana Martins (Ouvidoria), que precisa de contexto e acompanhamento sem planilhas.

Funcionais: pesquisa por URL de setor; nota geral obrigatória 1–10; expediente gravado em cada avaliação; Ouvidoria com histórico, providência e status; relatórios em PDF, Excel e CSV com identificação; questões opcionais; manifestação; anonimato/telefone; dashboard, filtros, exportação, escala e TV Wall. Não funcionais: mobile-first, contraste, navegação por teclado, validação, rastreabilidade e LGPD.

| Regra | Evidência |
|---|---|
| Nota 1/2 acolhe Ouvidoria | fluxo da pesquisa, etapa 3 |
| Dados atualizam indicadores | `POST /api/responses` e dashboard |
| TV não identifica pessoas | rota `/tv-wall` usa apenas agregados |
| Telefone restrito | API de manifestações por perfil |
