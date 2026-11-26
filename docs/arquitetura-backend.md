# Arquitetura backend

`GET /api/survey?sector=` retorna somente a pergunta global e perguntas ativas daquele setor. `/api/questions/general` exige Admin Total; `/api/questions/:sector` verifica Admin Total ou vínculo do gestor ao setor em todas as operações. Alterações são auditadas e incrementam versão.

O servidor separa rotas públicas, autenticação, respostas e consultas analíticas. Em produção, use controllers, services, repositories ORM/queries parametrizadas e PostgreSQL. A demonstração local mantém o mesmo contrato REST com arquivo JSON para inicialização sem infraestrutura. Validação ocorre na borda; RBAC restringe manifestação/telefone; HTTPS, rate limiting, JWT assinado, hash Argon2, logs de auditoria e backups são obrigatórios na implantação.
