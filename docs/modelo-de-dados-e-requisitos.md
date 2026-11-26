# Modelo de dados e requisitos

`survey_questions` contém escopo global/setorial, tipo, opções, ordem, status e versão; `user_sectors` vincula gestores a múltiplos setores. `answer_details.question_snapshot` preserva o texto e a configuração respondidos.

Entidades: `users` pertence a perfil e opcionalmente setor; `sectors` possui `schedules`; cada escala liga setor, equipe, data e turno; `survey_responses` referencia setor/escala e possui `answer_details`; uma resposta pode gerar uma `manifestation`; `audit_logs` registra acesso. PostgreSQL oferece transações, chaves estrangeiras, índices e integridade para esse relacionamento.
