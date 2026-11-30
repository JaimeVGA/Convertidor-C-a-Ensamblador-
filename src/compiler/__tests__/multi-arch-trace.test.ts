import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../examples';
import { compile, simulateProgram } from '../compile';
import { generateMipsTrace } from '../mips/trace';
import { generateArmTrace } from '../arm/trace';

function getExampleCode(id: string): string {
  const found = EXAMPLES.find((e) => e.id === id);
  if (!found) {
    throw new Error(`Ejemplo no encontrado: ${id}`);
  }
  return found.codigo;
}

describe('Datapath Tracer MIPS32: Paridad con el Simulador y Señales de Control', () => {
  const mipsCases: Array<{ id: string; inputs: Record<string, number> }> = [
    { id: 'collatz', inputs: { n: 6 } },
    { id: 'suma_n', inputs: { n: 10 } },
    { id: 'mcd_euclides', inputs: { a: 48, b: 18 } },
  ];

  const modes: Array<'signed' | 'unsigned'> = ['signed', 'unsigned'];

  for (const mode of modes) {
    for (const testCase of mipsCases) {
      it(`produce traza y estado idénticos al simulador en "${testCase.id}" (modo ${mode})`, () => {
        const out = compile(getExampleCode(testCase.id), {
          arch: 'mips',
          romDepth: 64,
          mipsArithmeticMode: mode,
        });
        expect(out.ok).toBe(true);
        if (!out.ok) return;

        const sim = simulateProgram('mips', out.listado, out.variables, testCase.inputs);
        const trace = generateMipsTrace(out.listado, out.variables, testCase.inputs);

        expect(sim.halted).toBe(true);
        expect(trace.halted).toBe(true);
        expect(trace.truncated).toBe(false);
        expect(trace.error).toBeUndefined();
        expect(trace.steps.length).toBe(sim.stepsExecuted);

        const lastStep = trace.steps[trace.steps.length - 1];
        expect(lastStep).toBeDefined();
        expect(lastStep.isHalt).toBe(true);
        expect(lastStep.registersAfter).toEqual(Array.from(sim.registers));

        for (const v of sim.variableResults) {
          expect(lastStep.ramAfter[v.ramAddr]).toBe(v.ramValue);
          expect(sim.ram.get(v.ramAddr)).toBe(v.ramValue);
        }
      });
    }
  }

  it('expone señales de control exactas para LW, SW, ANDI (zeroExt), BNE/BEQ y modos ADD/ADDU', () => {
    const snippet = `
      int a;
      int b = a & 6;
      int acc = 0;
      while (b > 0) {
        acc = acc + 3;
        b = b - 1;
      }
    `;

    const signedOut = compile(snippet, {
      arch: 'mips',
      romDepth: 64,
      mipsArithmeticMode: 'signed',
    });
    expect(signedOut.ok).toBe(true);
    if (!signedOut.ok) return;

    const unsignedOut = compile(snippet, {
      arch: 'mips',
      romDepth: 64,
      mipsArithmeticMode: 'unsigned',
    });
    expect(unsignedOut.ok).toBe(true);
    if (!unsignedOut.ok) return;

    const signedTrace = generateMipsTrace(signedOut.listado, signedOut.variables, { a: 15 });
    const unsignedTrace = generateMipsTrace(unsignedOut.listado, unsignedOut.variables, { a: 15 });

    expect(signedTrace.halted).toBe(true);
    expect(unsignedTrace.halted).toBe(true);
    expect(signedTrace.steps.some((s) => s.mnemonic === 'ADDI' || s.mnemonic === 'ADD')).toBe(true);
    expect(unsignedTrace.steps.some((s) => s.mnemonic === 'ADDIU' || s.mnemonic === 'ADDU')).toBe(
      true
    );

    const lwSteps = signedTrace.steps.filter((s) => s.mnemonic === 'LW');
    expect(lwSteps.length).toBeGreaterThan(0);
    for (const s of lwSteps) {
      expect(s.control.memToReg).toBe(1);
      expect(s.control.regWrite).toBe(1);
      expect(s.control.aluSrc).toBe(1);
      expect(s.control.regDst).toBe(0);
      expect(s.control.memWrite).toBe(0);
      expect(s.useMemRead).toBe(true);
      expect(s.writeBackData).toBe(s.readData);
    }

    const swSteps = signedTrace.steps.filter((s) => s.mnemonic === 'SW');
    expect(swSteps.length).toBeGreaterThan(0);
    for (const s of swSteps) {
      expect(s.control.memWrite).toBe(1);
      expect(s.control.regWrite).toBe(0);
      expect(s.control.aluSrc).toBe(1);
      expect(s.useMemWrite).toBe(true);
      expect(s.changedRamAddr).toBe(s.aluResult >>> 0);
    }

    const andiSteps = signedTrace.steps.filter((s) => s.mnemonic === 'ANDI');
    expect(andiSteps.length).toBeGreaterThan(0);
    for (const s of andiSteps) {
      expect(s.control.zeroExt).toBe(1);
      expect(s.control.regDst).toBe(0);
      expect(s.control.aluSrc).toBe(1);
      expect(s.extImm).toBe(s.imm16 & 0xffff);
    }

    const branchSteps = signedTrace.steps.filter(
      (s) => s.mnemonic === 'BEQ' || s.mnemonic === 'BNE'
    );
    expect(branchSteps.length).toBeGreaterThan(0);
    for (const s of branchSteps) {
      expect(s.control.branch).toBe(1);
      expect(s.control.aluSrc).toBe(0);
      expect(s.branchOffset).toBe((s.extImm << 2) | 0);
      expect(s.pcBranch).toBe((s.pcPlus4 + s.branchOffset) | 0);
      const expectedTake = s.control.branchNE === 1 ? !s.zeroFlag : s.zeroFlag;
      expect(s.takeBranch).toBe(expectedTake);
    }
  });
});

describe('Datapath Tracer ARM32: Paridad con el Simulador, CPSR y Barrel Shifter', () => {
  const armCases: Array<{ id: string; inputs: Record<string, number> }> = [
    { id: 'collatz', inputs: { n: 6 } },
    { id: 'suma_n', inputs: { n: 10 } },
    { id: 'mcd_euclides', inputs: { a: 48, b: 18 } },
    { id: 'max_abs', inputs: { x: -25, y: 14 } },
  ];

  for (const testCase of armCases) {
    it(`produce traza, RAM y banderas CPSR idénticas al simulador en "${testCase.id}"`, () => {
      const out = compile(getExampleCode(testCase.id), {
        arch: 'arm',
        romDepth: 64,
      });
      expect(out.ok).toBe(true);
      if (!out.ok) return;

      const sim = simulateProgram('arm', out.listado, out.variables, testCase.inputs);
      const trace = generateArmTrace(out.listado, out.variables, testCase.inputs);

      expect(sim.halted).toBe(true);
      expect(trace.halted).toBe(true);
      expect(trace.truncated).toBe(false);
      expect(trace.error).toBeUndefined();
      expect(trace.steps.length).toBe(sim.stepsExecuted);

      const lastStep = trace.steps[trace.steps.length - 1];
      expect(lastStep).toBeDefined();
      expect(lastStep.isHalt).toBe(true);
      expect(lastStep.registersAfter).toEqual(Array.from(sim.registers));
      expect(lastStep.flagsAfter).toEqual(sim.flags);

      for (const v of sim.variableResults) {
        expect(lastStep.ramAfter[v.ramAddr]).toBe(v.ramValue);
        expect(sim.ram.get(v.ramAddr)).toBe(v.ramValue);
      }
    });
  }

  it('expone señales de control para CMP/CMPI, STR (regSrc1), Barrel Shifter y saltos PC+8', () => {
    const out = compile(getExampleCode('collatz'), {
      arch: 'arm',
      romDepth: 64,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    const trace = generateArmTrace(out.listado, out.variables, { n: 6 });
    expect(trace.halted).toBe(true);

    const cmpSteps = trace.steps.filter(
      (s) => s.mnemonic === 'CMP' || s.mnemonic === 'CMPI'
    );
    expect(cmpSteps.length).toBeGreaterThan(0);
    for (const s of cmpSteps) {
      expect(s.control.flagWrite).toBe(1);
      expect(s.control.regWrite).toBe(0);
      expect(s.control.memWrite).toBe(0);
      expect(s.flagsAfter.Z).toBe(s.aluResult === 0);
      expect(s.flagsAfter.N).toBe(s.aluResult < 0);
    }

    const strSteps = trace.steps.filter((s) => s.mnemonic === 'STR');
    expect(strSteps.length).toBeGreaterThan(0);
    for (const s of strSteps) {
      expect(s.control.regSrc1).toBe(1);
      expect(s.control.memWrite).toBe(1);
      expect(s.control.regWrite).toBe(0);
      expect(s.ra2).toBe(s.rd);
      expect(s.useMemWrite).toBe(true);
      expect(s.changedRamAddr).toBe(s.aluResult >>> 0);
    }

    const shifterSteps = trace.steps.filter((s) =>
      ['LSL', 'LSR', 'ASR', 'LSLI', 'LSRI', 'ASRI'].includes(s.mnemonic)
    );
    expect(shifterSteps.length).toBeGreaterThan(0);
    for (const s of shifterSteps) {
      expect(s.control.useShifter).toBe(1);
      expect(s.useShifter).toBe(true);
      expect(s.writeBackData).toBe(s.aluResult);
    }

    const branchSteps = trace.steps.filter((s) => s.control.branch === 1);
    expect(branchSteps.length).toBeGreaterThan(0);
    for (const s of branchSteps) {
      expect(s.pcPlus8).toBe(s.pc + 8);
      expect(s.branchTarget).toBe((s.pcPlus8 + (s.extImm << 2)) | 0);
      expect(s.takeBranch).toBe(s.condMet);
      if (s.takeBranch) {
        expect(s.nextPc).toBe(s.branchTarget);
      } else {
        expect(s.nextPc).toBe(s.pcPlus4);
      }
    }
  });
});
