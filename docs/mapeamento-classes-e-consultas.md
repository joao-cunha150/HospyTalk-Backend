# Mapeamento de classes e consultas

`SurveyService` carrega a pergunta global seguida exclusivamente das perguntas ativas do setor. `QuestionService` valida Admin Total para a global e associação do gestor ao setor antes de qualquer modificação.

Na evolução modular: `AuthService`, `ResponseService`, `DashboardService`, `ManifestationService`, `ScheduleService`; cada um depende de repositório correspondente. Consultas principais: média/positivas por filtros, agrupamento setor/turno/equipe, manifestações por status e exportação filtrada. Todos os filtros devem ser parametrizados pelo ORM.
