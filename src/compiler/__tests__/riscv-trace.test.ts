import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../examples';
import { compile, simulateProgram } from '../compile';
import { generateRiscvTrace } from '../riscv/trace';

describe('Trazador Ciclo a Ciclo del Procesador RISC-V (U1..U18)', () => {
  it('reproduce exactamente los resultados finales en RAM de simulateProgram para Collatz, Suma y MCD', () => {
    const cases: Array<{ id: string; inputs: Record<string, number> }> = [
      { id: 'collatz', inputs: { n: 6 } },
      { id: 'suma_n', inputs: { n: 10 } },
      { id: 'mcd_euclides', inputs: { a: 48, b: 18 } },
    ];

    for (const c of cases) {
      const example = EXAMPLES.find((e) => e.id === c.id)!;
      const out = compile(example.codigo, { arch: 'riscv', romDepth: 64 });
      expect(out.ok).toBe(true);
      if (!out.ok) continue;

      const sim = simulateProgram('riscv', out.listado, out.variables, c.inputs);
      const trace = generateRiscvTrace(out.listado, out.variables, c.inputs);

      expect(trace.halted).toBe(true);
      expect(trace.error).toBeUndefined();
      expect(trace.steps.length).toBe(sim.stepsExecuted);

      const lastStep = trace.steps[trace.steps.length - 1];
      expect(lastStep.isHalt).toBe(true);
      for (const vr of sim.variableResults) {
        expect(lastStep.ramAfter[vr.ramAddr]).toBe(vr.ramValue);
      }
    }
  });

  it('calcula señales de control U2, U8, U11 y toma de saltos correctamente para R, I, L, S y B', () => {
    const code = `
      int a;
      int b = 3;
      int c = a + b;
      if (c > 5) {
        c = c + 1;
      }
    `;
    const out = compile(code, { arch: 'riscv', romDepth: 64 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    // Case 1: a = 4 -> c = 7 > 5 -> branch NOT taken (falls into thenBranch)
    const traceTaken = generateRiscvTrace(out.listado, out.variables, { a: 4 });
    expect(traceTaken.halted).toBe(true);

    // Cycle 0: LW x10, 0(x0) (Type L)
    const lwStep = traceTaken.steps[0];
    expect(lwStep.mnemonic).toBe('LW');
    expect(lwStep.control.aluSrc).toBe(1);
    expect(lwStep.control.regWrite).toBe(1);
    expect(lwStep.control.resultSrc).toBe(1);
    expect(lwStep.control.memWrite).toBe(0);
    expect(lwStep.readData).toBe(4);
    expect(lwStep.resultadoFinal).toBe(4);
    expect(lwStep.changedReg).toBe(10);

    // Cycle 1: ADDI x11, x0, 3 (Type I)
    const addiStep = traceTaken.steps[1];
    expect(addiStep.mnemonic).toBe('ADDI');
    expect(addiStep.control.aluSrc).toBe(1);
    expect(addiStep.control.regWrite).toBe(1);
    expect(addiStep.control.resultSrc).toBe(0);
    expect(addiStep.immExt).toBe(3);

    // Cycle 2: ADD x12, x10, x11 (Type R)
    const addStep = traceTaken.steps[2];
    expect(addStep.mnemonic).toBe('ADD');
    expect(addStep.control.aluSrc).toBe(0);
    expect(addStep.control.regWrite).toBe(1);
    expect(addStep.aluResult).toBe(7);

    // Look for an SW step in the epilogue (Type S)
    const swStep = traceTaken.steps.find((s) => s.mnemonic === 'SW' && s.aluResult === 8);
    expect(swStep).toBeDefined();
    expect(swStep!.control.immSrc).toBe(1);
    expect(swStep!.control.memWrite).toBe(1);
    expect(swStep!.control.regWrite).toBe(0);
    expect(swStep!.changedRamAddr).toBe(8);
    expect(swStep!.ramAfter[8]).toBe(8);

    // Check inverse branch on `if (c > 5)`: emits BGE x5, x12, finsi_0 (or similar)
    const branchStep = traceTaken.steps.find(
      (s) => s.tipo === 'B' && !s.isHalt
    );
    expect(branchStep).toBeDefined();
    expect(branchStep!.control.branch).toBe(1);
    expect(branchStep!.takeBranch).toBe(false);
    expect(branchStep!.pcIncrement).toBe(4);
  });
});
