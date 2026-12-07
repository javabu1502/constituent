import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { settleTitle } from '../story-compose';
import { spanishRelated, absenceClaims } from '../story-faithful';

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

describe('1. the judge and the rewrite prompts', () => {
  const s = src('story-compose.ts');
  const rule = 'What they ask for is not something that happened: asking for a rent discount does not make "we keep paying full rent" true. A date ("the 22nd") is never turned into a count of days. "Took five weeks to fix" is false when they said it is still not fixed.';
  it('both prompts carry the three sentences', () => {
    expect(s.split(rule).length - 1).toBe(2);
  });
});

describe('3. Spanish word relation', () => {
  it.each([
    ['avisarme', 'avisó', true],
    ['avisarnos', 'avisaron', true],
    ['explicación', 'explicó', true],
    ['contar', 'contrato', false],
    ['pagar', 'página', false],
    ['trabajo', 'trabajé', true],
  ])('%s vs %s', (a, b, want) => {
    expect(spanishRelated(a, b)).toBe(want);
  });
  const PROBE: [string, string, boolean][] = [
    ['Me subieron la renta sin aviso', 'Me subieron la renta de $1,100 a $1,650 en julio.', false],
    ['Cerraron la clínica sin avisar', 'La clínica cerró en junio y ahora voy a Sun Valley.', false],
    ['Tres meses sin contar con transporte', 'Firmé el contrato en mayo y el autobús dejó de pasar.', false],
    ['Cinco semanas sin pagar la renta', 'Leí en la página del condado que había ayuda con la renta.', false],
    ['Dos años sin trabajo después de la lesión', 'Trabajé en la bodega hasta mayo y me lastimé la espalda.', false],
    ['Nos quedamos sin seguro médico', 'Seguimos comprando agua embotellada cada semana.', false],
    ['El autobús no llegó nueve veces sin avisarme', 'En septiembre el autobús no llegó nueve veces. Nadie me avisó.', true],
    ['Me subieron la renta sin aviso', 'Me subieron la renta en julio. No hubo aviso.', true],
    ['Seis días sin insulina', 'En agosto me quedé sin insulina seis días.', true],
    ['Tres meses sin licencia', 'Sin licencia no pude manejar al trabajo.', true],
    ['Cerraron el programa sin avisarnos', 'No nos avisaron que lo iban a cerrar.', true],
    ['Me quitaron horas sin explicación', 'Me bajaron de 40 horas a 18. Nadie me explicó por qué.', true],
  ];
  it.each(PROBE)('probe: %s', (title, teller, supported) => {
    const claims = absenceClaims(title, teller);
    expect(claims.length).toBeGreaterThan(0);
    expect(claims.every((c) => c.supported)).toBe(supported);
  });
});

describe('2. plain-title fallback', () => {
  const body = 'El agua salió café durante cinco semanas. Pedimos un descuento en la renta.';
  const teller = ['El agua salió café durante cinco semanas. Pedimos un descuento en la renta.'];
  const run = (verdicts: unknown[]) => {
    let n = 0;
    const judge = async (system: string) => {
      if (/You write the title/.test(system)) return JSON.stringify({ title: 'Seguimos pagando renta completa doce veces' });
      return JSON.stringify(verdicts[Math.min(n++, verdicts.length - 1)]);
    };
    return settleTitle('El agua salió café y seguimos pagando renta completa', body, { judge, transcript: '', tellerText: teller.join('\n'), tellerMsgs: teller, topic: [], declinedNote: '', log: [] });
  };
  it('the second verdict plain title wins over the first', async () => {
    const out = await run([{ true: false, fault: 'renta completa', plain: 'El agua salió café durante cinco semanas' }, { true: false, fault: 'x', plain: 'El agua salió café y pedimos un descuento en la renta' }]);
    expect(out).toBe('El agua salió café y pedimos un descuento en la renta');
  });
  it('a plain title in another language than the story is skipped', async () => {
    const out = await run([{ true: false, fault: 'renta completa', plain: 'The water ran brown for five weeks' }, { true: false, fault: 'x', plain: 'El agua salió café durante cinco semanas' }]);
    expect(out).toBe('El agua salió café durante cinco semanas');
  });
  it('only an English plain title: the last resort is the original', async () => {
    const out = await run([{ true: false, fault: 'renta completa', plain: 'The water ran brown for five weeks' }]);
    expect(out).toBe('El agua salió café y seguimos pagando renta completa');
  });
});

describe('5. Spanish where-it-stands pair', () => {
  it('the question prompt has the wrong and right lines', () => {
    const p = src('story-guide-prompt.ts');
    expect(p).toContain('Wrong: "¿Dónde está su situación de vivienda ahora?" Right: "¿Cómo está su situación de vivienda ahora?"');
  });
});
