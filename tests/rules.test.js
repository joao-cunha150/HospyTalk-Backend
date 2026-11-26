const test=require('node:test'),assert=require('node:assert/strict');
function shift(h){return h<12?'manhã':h<18?'tarde':'noite'} function critical(n,limit=4){return n<=limit} // regra: nota crítica = rating <= criticalLimit (padrão 4, escala 1 a 10)
test('calcula turno corretamente',()=>{assert.equal(shift(8),'manhã');assert.equal(shift(14),'tarde');assert.equal(shift(22),'noite')});
test('classifica notas críticas',()=>{assert.ok(critical(1));assert.ok(critical(4));assert.ok(!critical(5));assert.ok(!critical(8));assert.ok(critical(5,5))});
