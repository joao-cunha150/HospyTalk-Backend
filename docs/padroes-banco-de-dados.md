# Padrões de banco de dados

Tabelas e colunas usam `snake_case`, chaves primárias `id`, chaves externas com sufixo `_id`, datas em `timestamptz` e exclusão em cascata apenas para detalhes dependentes. Índices cobrem setor/data e contexto da escala. Restrições `unique` evitam escala duplicada por setor/data/turno.
