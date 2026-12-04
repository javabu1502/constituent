import { describe, it, expect } from 'vitest';
import { numbersIn } from '../story-numbers';

const has = (t: string) => [...numbersIn(t)];
describe('number words sit on word boundaries', () => {
  it.each([
    ['Yo tenía un trabajo en la clínica', []],
    ['Tenía dos hijos', ['2']],
    ['no tener seguro, tenemos que pagar', []],
    ['I do it once a week and once more', []],
    ['someone told me; anyone, everyone, nobody', []],
    ['I often worry; often enough', []],
    ['todos los días, dos horas', ['2']],
    ['we paid ten dollars and twelve more', ['10', '12']],
    ['stone, tone, tent, often, written, kitten', []],
    ['Trabajé once horas y me pagaron doce', ['11', '12']],
    ['ocho años, nuevo trabajo, cincuenta y dos', ['8', '52']],
    ['The tenant sixteenth', []],
  ])('%s', (text, want) => expect(has(text).sort()).toEqual([...want].sort()));
});
