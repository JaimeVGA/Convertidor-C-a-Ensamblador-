import { describe, expect, it } from 'vitest';
import { simulateProgram } from '../compile';
import {
  getDefaultCustomAsm,
  parseCustomAssembly,
} from '../customAsmParser';
import { generateRiscvTrace } from '../riscv/trace';
import { generateMipsTrace } from '../mips/trace';
import { generateArmTrace } from '../arm/trace';
import type { ExtraSimInit } from '../types';

describe('Simulador Universal: Ensamblador Libre, Hex 32b y Ejecución Paso a Paso', () => {
  it('ensambla y ejecuta los programas por defecto de RISC-V, MIPS32 y ARM32 con paridad exacta', () => {
    // RISC-V default
    const rvParsed = parseCustomAssembly(getDefaultCustomAsm('riscv'), 'riscv');
    expect(rvParsed.ok).toBe(true);
    const rvSim = simulateProgram('riscv', rvParsed.listado, [], {});
    const rvTrace = generateRiscvTrace(rvParsed.listado, [], {});
    expect(rvSim.halted).toBe(true);
    expect(rvTrace.halted).toBe(true);
    expect(rvTrace.error).toBeUndefined();
    expect(rvTrace.steps.length).toBe(rvSim.stepsExecuted);
    expect(rvSim.ram.get(0)).toBe(15);
    expect(rvTrace.steps[rvTrace.steps.length - 1].ramAfter[0]).toBe(15);

    // MIPS32 default
    const mipsParsed = parseCustomAssembly(getDefaultCustomAsm('mips'), 'mips');
    expect(mipsParsed.ok).toBe(true);
    const mipsSim = simulateProgram('mips', mipsParsed.listado, [], {});
    const mipsTrace = generateMipsTrace(mipsParsed.listado, [], {});
    expect(mipsSim.halted).toBe(true);
    expect(mipsTrace.halted).toBe(true);
    expect(mipsTrace.error).toBeUndefined();
    expect(mipsTrace.steps.length).toBe(mipsSim.stepsExecuted);
    expect(mipsSim.ram.get(0)).toBe(15);
    expect(mipsTrace.steps[mipsTrace.steps.length - 1].ramAfter[0]).toBe(15);

    // ARM32 default
    const armParsed = parseCustomAssembly(getDefaultCustomAsm('arm'), 'arm');
    expect(armParsed.ok).toBe(true);
    const armSim = simulateProgram('arm', armParsed.listado, [], {});
    const armTrace = generateArmTrace(armParsed.listado, [], {});
    expect(armSim.halted).toBe(true);
    expect(armTrace.halted).toBe(true);
    expect(armTrace.error).toBeUndefined();
    expect(armTrace.steps.length).toBe(armSim.stepsExecuted);
    expect(armSim.ram.get(0)).toBe(15);
    expect(armTrace.steps[armTrace.steps.length - 1].ramAfter[0]).toBe(15);
  });

  it('soporta alias ABI, pseudoinstrucciones, palabras Hex 32b y extraInit en RISC-V', () => {
    const src = `
      // Carga palabra hex: 0x00500093 = ADDI x1, x0, 5
      0x00500093
      li t0, 7
      nop
      add a0, x1, t0
      mv a1, a0
      lw t1, 4(zero)
      add a2, a1, t1
      sw a2, 8(zero)
      j done
      li a2, 999
    done:
    `;

    const parsed = parseCustomAssembly(src, 'riscv');
    expect(parsed.ok).toBe(true);

    const extra: ExtraSimInit = { ram: { 4: 30 }, regs: { 2: 42 } };
    const sim = simulateProgram('riscv', parsed.listado, [], {}, 1000, extra);
    const trace = generateRiscvTrace(parsed.listado, [], {}, 1000, extra);

    expect(sim.halted).toBe(true);
    expect(trace.halted).toBe(true);
    expect(trace.steps.length).toBe(sim.stepsExecuted);
    expect(sim.registers[1]).toBe(5);
    expect(sim.registers[2]).toBe(42);
    expect(sim.registers[10]).toBe(12); // a0 = x10
    expect(sim.registers[11]).toBe(12); // a1 = x11
    expect(sim.registers[12]).toBe(42); // a2 = x12 = 12 + 30
    expect(sim.ram.get(8)).toBe(42);
    expect(trace.steps[trace.steps.length - 1].registersAfter).toEqual(Array.from(sim.registers));
  });

  it('soporta ensamblador libre MIPS32 con pseudos, RAM inicial y registros iniciales', () => {
    const src = `
      li $t0, 10
      lw $t1, 0($zero)
      add $s0, $t0, $t1
      move $s1, $s0
      sw $s1, 4($zero)
      nop
    `;

    const parsed = parseCustomAssembly(src, 'mips');
    expect(parsed.ok).toBe(true);

    const extra: ExtraSimInit = { ram: { 0: 25 }, regs: { 18: 99 } };
    const sim = simulateProgram('mips', parsed.listado, [], {}, 1000, extra);
    const trace = generateMipsTrace(parsed.listado, [], {}, 1000, extra);

    expect(sim.halted).toBe(true);
    expect(trace.halted).toBe(true);
    expect(trace.steps.length).toBe(sim.stepsExecuted);
    expect(sim.registers[16]).toBe(35); // $s0
    expect(sim.registers[17]).toBe(35); // $s1
    expect(sim.registers[18]).toBe(99); // $s2 from extraInit
    expect(sim.ram.get(4)).toBe(35);
    expect(trace.steps[trace.steps.length - 1].registersAfter).toEqual(Array.from(sim.registers));
  });

  it('soporta ensamblador libre ARM32 con sintaxis estándar, CPSR, LDR/STR y fall-through', () => {
    const src = `
      MOV R0, #12
      ADD R1, R0, #8
      SUB R2, R1, R0
      CMP R2, #8
      BEQ ok
      MOV R2, #0
    ok:
      STR R2, [R12, #0]
      LDR R3, [R12]
    `;

    const parsed = parseCustomAssembly(src, 'arm');
    expect(parsed.ok).toBe(true);

    const extra: ExtraSimInit = { regs: { 4: 77 } };
    const sim = simulateProgram('arm', parsed.listado, [], {}, 1000, extra);
    const trace = generateArmTrace(parsed.listado, [], {}, 1000, extra);

    expect(sim.halted).toBe(true);
    expect(trace.halted).toBe(true);
    expect(trace.steps.length).toBe(sim.stepsExecuted);
    expect(sim.registers[0]).toBe(12);
    expect(sim.registers[1]).toBe(20);
    expect(sim.registers[2]).toBe(8);
    expect(sim.registers[3]).toBe(8);
    expect(sim.registers[4]).toBe(77);
    expect(sim.flags?.Z).toBe(true);
    expect(sim.ram.get(0)).toBe(8);
    expect(trace.steps[trace.steps.length - 1].flagsAfter).toEqual(sim.flags);
  });

  it('reporta errores claros en español cuando el ensamblador libre es inválido', () => {
    const badRv = parseCustomAssembly('FOOBAR x1, x2, x3', 'riscv');
    expect(badRv.ok).toBe(false);
    expect(badRv.errores[0].linea).toBe(1);
    expect(badRv.errores[0].mensaje).toContain('desconocida');

    const badLabel = parseCustomAssembly('BEQ x1, x2, no_existe', 'riscv');
    expect(badLabel.ok).toBe(false);
    expect(badLabel.errores[0].mensaje).toContain('no_existe');

    const empty = parseCustomAssembly('   # solo comentario', 'mips');
    expect(empty.ok).toBe(false);
    expect(empty.errores.length).toBeGreaterThan(0);
  });
});
