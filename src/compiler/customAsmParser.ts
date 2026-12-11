import { CompileError, createError } from './errors';
import type { AssembledLine, DecodedInstruction, TargetArch } from './types';
import {
  AsmInstruction as RiscvInstruction,
  decodeFields as decodeRiscvFields,
  encodeInstruction as encodeRiscvInstruction,
  formatAsmText as formatRiscvAsmText,
  toHex32,
} from './riscv/encoder';
import { SUPPORTED_ISA as RISCV_ISA, SupportedMnemonic as RiscvMnemonic } from './riscv/isa';
import {
  decodeMipsFields,
  encodeMipsInstruction,
  formatMipsAsmText,
  MipsInstruction,
} from './mips/encoder';
import {
  formatMipsReg,
  MIPS_REG_NAMES,
  MipsMnemonic,
  SUPPORTED_MIPS_ISA,
} from './mips/isa';
import {
  ArmInstruction,
  decodeArmFields,
  encodeArmInstruction,
  formatArmAsmText,
} from './arm/encoder';
import {
  ArmMnemonic,
  formatArmReg,
  SUPPORTED_ARM_ISA,
} from './arm/isa';

export interface CustomAsmParseResult {
  ok: boolean;
  listado: AssembledLine[];
  errores: CompileError[];
}

const MAX_CUSTOM_INSTRUCTIONS = 1024;

const RISCV_ABI_MAP: Record<string, number> = {
  zero: 0,
  ra: 1,
  sp: 2,
  gp: 3,
  tp: 4,
  t0: 5,
  t1: 6,
  t2: 7,
  s0: 8,
  fp: 8,
  s1: 9,
  a0: 10,
  a1: 11,
  a2: 12,
  a3: 13,
  a4: 14,
  a5: 15,
  a6: 16,
  a7: 17,
  s2: 18,
  s3: 19,
  s4: 20,
  s5: 21,
  s6: 22,
  s7: 23,
  s8: 24,
  s9: 25,
  s10: 26,
  s11: 27,
  t3: 28,
  t4: 29,
  t5: 30,
  t6: 31,
};

const MIPS_ALIAS_MAP: Record<string, number> = (() => {
  const map: Record<string, number> = { s8: 30 };
  MIPS_REG_NAMES.forEach((name, idx) => {
    map[name.toLowerCase()] = idx;
    map[name.slice(1).toLowerCase()] = idx;
  });
  return map;
})();

const ARM_REG_MAP: Record<string, number> = {
  r0: 0,
  r1: 1,
  r2: 2,
  r3: 3,
  r4: 4,
  r5: 5,
  r6: 6,
  r7: 7,
  r8: 8,
  r9: 9,
  r10: 10,
  r11: 11,
  fp: 11,
  r12: 12,
  ip: 12,
  r13: 13,
  sp: 13,
  r14: 14,
  lr: 14,
  r15: 15,
  pc: 15,
};

function stripLineComment(line: string, arch: TargetArch): string {
  let out = line;
  const slashIdx = out.indexOf('//');
  if (slashIdx !== -1) out = out.slice(0, slashIdx);
  const semiIdx = out.indexOf(';');
  if (semiIdx !== -1) out = out.slice(0, semiIdx);
  if (arch === 'arm') {
    const atIdx = out.indexOf('@');
    if (atIdx !== -1) out = out.slice(0, atIdx);
  } else {
    const hashIdx = out.indexOf('#');
    if (hashIdx !== -1) out = out.slice(0, hashIdx);
  }
  return out.trim();
}

function splitOperands(rest: string): string[] {
  const parts: string[] = [];
  let current = '';
  let bracketDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);

    if (ch === ',' && bracketDepth === 0 && parenDepth === 0) {
      if (current.trim().length > 0) {
        parts.push(current.trim());
      }
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function parseIntLiteral(raw: string, allowHashPrefix = false): number | null {
  let s = raw.trim();
  if (allowHashPrefix && s.startsWith('#')) {
    s = s.slice(1).trim();
  }
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(s)) {
    const neg = s.startsWith('-');
    const clean = s.replace(/^[+-]?0[xX]/, '');
    const val = parseInt(clean, 16);
    return neg ? -val : val;
  }
  if (/^[+-]?0[bB][01]+$/.test(s)) {
    const neg = s.startsWith('-');
    const clean = s.replace(/^[+-]?0[bB]/, '');
    const val = parseInt(clean, 2);
    return neg ? -val : val;
  }
  if (/^[+-]?\d+$/.test(s)) {
    return parseInt(s, 10);
  }
  return null;
}

function parseRiscvReg(raw: string): number | null {
  const key = raw.trim().toLowerCase();
  if (key in RISCV_ABI_MAP) return RISCV_ABI_MAP[key];
  const m = /^x(\d+)$/.exec(key);
  if (m) {
    const n = Number(m[1]);
    if (n >= 0 && n <= 31) return n;
  }
  return null;
}

function parseMipsReg(raw: string): number | null {
  const key = raw.trim().toLowerCase();
  if (key in MIPS_ALIAS_MAP) return MIPS_ALIAS_MAP[key];
  const m = /^\$(\d+)$/.exec(key);
  if (m) {
    const n = Number(m[1]);
    if (n >= 0 && n <= 31) return n;
  }
  return null;
}

function parseArmReg(raw: string): number | null {
  const key = raw.trim().toLowerCase();
  return key in ARM_REG_MAP ? ARM_REG_MAP[key] : null;
}

function parseMemOperandParen(
  raw: string,
  regParser: (s: string) => number | null
): { offset: number; base: number } | null {
  const m = /^([^()]*)\(([^()]+)\)$/.exec(raw.trim());
  if (!m) return null;
  const offStr = m[1].trim();
  const base = regParser(m[2].trim());
  if (base === null) return null;
  if (offStr === '') return { offset: 0, base };
  const offset = parseIntLiteral(offStr, false);
  if (offset === null) return null;
  return { offset, base };
}

function parseArmMemOperand(raw: string): { base: number; offset: number } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const inner = trimmed.slice(1, -1).trim();
  const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    const base = parseArmReg(parts[0]);
    return base === null ? null : { base, offset: 0 };
  }
  if (parts.length === 2) {
    const base = parseArmReg(parts[0]);
    const offset = parseIntLiteral(parts[1], true);
    if (base === null || offset === null) return null;
    return { base, offset };
  }
  return null;
}

function formatDecodedAsmFallback(arch: TargetArch, decoded: DecodedInstruction): string {
  if (arch === 'riscv') {
    const m = decoded.mnemonic.padEnd(5, ' ');
    switch (decoded.tipo) {
      case 'R':
        return `${m} x${decoded.rd ?? 0}, x${decoded.rs1 ?? 0}, x${decoded.rs2 ?? 0}`;
      case 'I':
        return `${m} x${decoded.rd ?? 0}, x${decoded.rs1 ?? 0}, ${decoded.imm ?? 0}`;
      case 'L':
        return `${m} x${decoded.rd ?? 0}, ${decoded.imm ?? 0}(x${decoded.rs1 ?? 0})`;
      case 'S':
        return `${m} x${decoded.rs2 ?? 0}, ${decoded.imm ?? 0}(x${decoded.rs1 ?? 0})`;
      case 'B':
        return `${m} x${decoded.rs1 ?? 0}, x${decoded.rs2 ?? 0}, ${decoded.imm ?? 0}`;
    }
  }
  if (arch === 'mips') {
    const spec = SUPPORTED_MIPS_ISA[decoded.mnemonic as MipsMnemonic];
    const m = decoded.mnemonic.padEnd(5, ' ');
    if (spec?.tipo === 'R') {
      if (spec.isShiftImm) {
        return `${m} ${formatMipsReg(decoded.rd ?? 0)}, ${formatMipsReg(decoded.rs2 ?? 0)}, ${decoded.imm ?? 0}`;
      }
      if (spec.isShiftVar) {
        return `${m} ${formatMipsReg(decoded.rd ?? 0)}, ${formatMipsReg(decoded.rs2 ?? 0)}, ${formatMipsReg(decoded.rs1 ?? 0)}`;
      }
      return `${m} ${formatMipsReg(decoded.rd ?? 0)}, ${formatMipsReg(decoded.rs1 ?? 0)}, ${formatMipsReg(decoded.rs2 ?? 0)}`;
    }
    if (decoded.tipo === 'I') {
      return `${m} ${formatMipsReg(decoded.rd ?? 0)}, ${formatMipsReg(decoded.rs1 ?? 0)}, ${decoded.imm ?? 0}`;
    }
    if (decoded.tipo === 'L' || decoded.tipo === 'S') {
      const rt = decoded.tipo === 'L' ? decoded.rd ?? 0 : decoded.rs2 ?? 0;
      return `${m} ${formatMipsReg(rt)}, ${decoded.imm ?? 0}(${formatMipsReg(decoded.rs1 ?? 0)})`;
    }
    return `${m} ${formatMipsReg(decoded.rs1 ?? 0)}, ${formatMipsReg(decoded.rs2 ?? 0)}, ${decoded.imm ?? 0}`;
  }
  // ARM
  const spec = SUPPORTED_ARM_ISA[decoded.mnemonic as ArmMnemonic];
  const op = (spec?.asmOp ?? decoded.mnemonic).padEnd(4, ' ');
  if (decoded.tipo === 'B') return `${op} ${decoded.imm ?? 0}`;
  if (decoded.tipo === 'L') return `${op} ${formatArmReg(decoded.rd ?? 0)}, [${formatArmReg(decoded.rs1 ?? 0)}, #${decoded.imm ?? 0}]`;
  if (decoded.tipo === 'S') return `${op} ${formatArmReg(decoded.rs2 ?? 0)}, [${formatArmReg(decoded.rs1 ?? 0)}, #${decoded.imm ?? 0}]`;
  if (spec?.asmOp === 'CMP') {
    return spec.isImm
      ? `${op} ${formatArmReg(decoded.rs1 ?? 0)}, #${decoded.imm ?? 0}`
      : `${op} ${formatArmReg(decoded.rs1 ?? 0)}, ${formatArmReg(decoded.rs2 ?? 0)}`;
  }
  if (spec?.asmOp === 'MOV' || spec?.asmOp === 'MVN') {
    return spec.isImm
      ? `${op} ${formatArmReg(decoded.rd ?? 0)}, #${decoded.imm ?? 0}`
      : `${op} ${formatArmReg(decoded.rd ?? 0)}, ${formatArmReg(decoded.rs1 ?? 0)}`;
  }
  if (spec?.isShiftImm) {
    return `${op} ${formatArmReg(decoded.rd ?? 0)}, ${formatArmReg(decoded.rs1 ?? 0)}, #${decoded.imm ?? 0}`;
  }
  if (spec?.isShiftReg) {
    return `${op} ${formatArmReg(decoded.rd ?? 0)}, ${formatArmReg(decoded.rs1 ?? 0)}, ${formatArmReg(decoded.rs2 ?? 0)}`;
  }
  return spec?.isImm
    ? `${op} ${formatArmReg(decoded.rd ?? 0)}, ${formatArmReg(decoded.rs1 ?? 0)}, #${decoded.imm ?? 0}`
    : `${op} ${formatArmReg(decoded.rd ?? 0)}, ${formatArmReg(decoded.rs1 ?? 0)}, ${formatArmReg(decoded.rs2 ?? 0)}`;
}

type ParsedItem =
  | {
      kind: 'rawWord';
      word: number;
      labels: string[];
      lineNo: number;
    }
  | {
      kind: 'riscv';
      instr: RiscvInstruction;
      lineNo: number;
    }
  | {
      kind: 'mips';
      instr: MipsInstruction;
      lineNo: number;
    }
  | {
      kind: 'arm';
      instr: ArmInstruction;
      lineNo: number;
    };

function parseRiscvLine(
  opRaw: string,
  ops: string[],
  labels: string[],
  lineNo: number
): RiscvInstruction | CompileError {
  const op = opRaw.toUpperCase();
  const err = (msg: string) => createError(lineNo, 1, msg);

  if (op === 'NOP') {
    return { mnemonic: 'ADDI', rd: 0, rs1: 0, imm: 0, labels, cLine: lineNo };
  }
  if (op === 'HALT') {
    return { mnemonic: 'BEQ', rs1: 0, rs2: 0, imm: 0, labels, cLine: lineNo };
  }
  if (op === 'MV' || op === 'MOVE') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} rd, rs`);
    const rd = parseRiscvReg(ops[0]);
    const rs1 = parseRiscvReg(ops[1]);
    if (rd === null || rs1 === null) return err(`Registro inválido en ${op}: ${ops.join(', ')}`);
    return { mnemonic: 'ADDI', rd, rs1, imm: 0, labels, cLine: lineNo };
  }
  if (op === 'LI') {
    if (ops.length !== 2) return err('LI requiere 2 operandos: LI rd, imm');
    const rd = parseRiscvReg(ops[0]);
    const imm = parseIntLiteral(ops[1]);
    if (rd === null || imm === null) return err(`Operandos inválidos en LI: ${ops.join(', ')}`);
    return { mnemonic: 'ADDI', rd, rs1: 0, imm, labels, cLine: lineNo };
  }
  if (op === 'NOT') {
    if (ops.length !== 2) return err('NOT requiere 2 operandos: NOT rd, rs');
    const rd = parseRiscvReg(ops[0]);
    const rs1 = parseRiscvReg(ops[1]);
    if (rd === null || rs1 === null) return err(`Registro inválido en NOT: ${ops.join(', ')}`);
    return { mnemonic: 'XORI', rd, rs1, imm: -1, labels, cLine: lineNo };
  }
  if (op === 'NEG') {
    if (ops.length !== 2) return err('NEG requiere 2 operandos: NEG rd, rs');
    const rd = parseRiscvReg(ops[0]);
    const rs2 = parseRiscvReg(ops[1]);
    if (rd === null || rs2 === null) return err(`Registro inválido en NEG: ${ops.join(', ')}`);
    return { mnemonic: 'SUB', rd, rs1: 0, rs2, labels, cLine: lineNo };
  }
  if (op === 'J' || op === 'B') {
    if (ops.length !== 1) return err(`${op} requiere 1 operando: ${op} etiqueta`);
    const num = parseIntLiteral(ops[0]);
    return num !== null
      ? { mnemonic: 'BEQ', rs1: 0, rs2: 0, imm: num, labels, cLine: lineNo }
      : { mnemonic: 'BEQ', rs1: 0, rs2: 0, targetLabel: ops[0], labels, cLine: lineNo };
  }
  if (op === 'BEQZ' || op === 'BNEZ') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} rs, etiqueta`);
    const rs1 = parseRiscvReg(ops[0]);
    if (rs1 === null) return err(`Registro inválido en ${op}: ${ops[0]}`);
    const num = parseIntLiteral(ops[1]);
    const mnem: RiscvMnemonic = op === 'BEQZ' ? 'BEQ' : 'BNE';
    return num !== null
      ? { mnemonic: mnem, rs1, rs2: 0, imm: num, labels, cLine: lineNo }
      : { mnemonic: mnem, rs1, rs2: 0, targetLabel: ops[1], labels, cLine: lineNo };
  }
  if (op === 'BGT' || op === 'BLE' || op === 'BGTU' || op === 'BLEU') {
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} rs1, rs2, etiqueta`);
    const r1 = parseRiscvReg(ops[0]);
    const r2 = parseRiscvReg(ops[1]);
    if (r1 === null || r2 === null) return err(`Registro inválido en ${op}: ${ops.join(', ')}`);
    const mapped: Record<string, RiscvMnemonic> = {
      BGT: 'BLT',
      BLE: 'BGE',
      BGTU: 'BLTU',
      BLEU: 'BGEU',
    };
    const num = parseIntLiteral(ops[2]);
    return num !== null
      ? { mnemonic: mapped[op], rs1: r2, rs2: r1, imm: num, labels, cLine: lineNo }
      : { mnemonic: mapped[op], rs1: r2, rs2: r1, targetLabel: ops[2], labels, cLine: lineNo };
  }

  const spec = RISCV_ISA[op as RiscvMnemonic];
  if (!spec) {
    return err(`Instrucción RISC-V desconocida o no soportada: '${opRaw}'.`);
  }

  switch (spec.tipo) {
    case 'R': {
      if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} rd, rs1, rs2`);
      const rd = parseRiscvReg(ops[0]);
      const rs1 = parseRiscvReg(ops[1]);
      const rs2 = parseRiscvReg(ops[2]);
      if (rd === null || rs1 === null || rs2 === null) {
        return err(`Registro inválido en ${op}: ${ops.join(', ')}`);
      }
      return { mnemonic: spec.mnemonic, rd, rs1, rs2, labels, cLine: lineNo };
    }
    case 'I': {
      if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} rd, rs1, imm`);
      const rd = parseRiscvReg(ops[0]);
      const rs1 = parseRiscvReg(ops[1]);
      const imm = parseIntLiteral(ops[2]);
      if (rd === null || rs1 === null || imm === null) {
        return err(`Operandos inválidos en ${op}: ${ops.join(', ')}`);
      }
      return { mnemonic: spec.mnemonic, rd, rs1, imm, labels, cLine: lineNo };
    }
    case 'L': {
      if (ops.length !== 2) return err(`LW requiere 2 operandos: LW rd, imm(rs1)`);
      const rd = parseRiscvReg(ops[0]);
      const mem = parseMemOperandParen(ops[1], parseRiscvReg);
      if (rd === null || !mem) {
        return err(`Formato de memoria inválido en LW: usa 'LW rd, offset(rs1)'`);
      }
      return { mnemonic: 'LW', rd, rs1: mem.base, imm: mem.offset, labels, cLine: lineNo };
    }
    case 'S': {
      if (ops.length !== 2) return err(`SW requiere 2 operandos: SW rs2, imm(rs1)`);
      const rs2 = parseRiscvReg(ops[0]);
      const mem = parseMemOperandParen(ops[1], parseRiscvReg);
      if (rs2 === null || !mem) {
        return err(`Formato de memoria inválido en SW: usa 'SW rs2, offset(rs1)'`);
      }
      return { mnemonic: 'SW', rs2, rs1: mem.base, imm: mem.offset, labels, cLine: lineNo };
    }
    case 'B': {
      if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} rs1, rs2, etiqueta`);
      const rs1 = parseRiscvReg(ops[0]);
      const rs2 = parseRiscvReg(ops[1]);
      if (rs1 === null || rs2 === null) {
        return err(`Registro inválido en ${op}: ${ops.join(', ')}`);
      }
      const num = parseIntLiteral(ops[2]);
      return num !== null
        ? { mnemonic: spec.mnemonic, rs1, rs2, imm: num, labels, cLine: lineNo }
        : { mnemonic: spec.mnemonic, rs1, rs2, targetLabel: ops[2], labels, cLine: lineNo };
    }
  }
}

function parseMipsLine(
  opRaw: string,
  ops: string[],
  labels: string[],
  lineNo: number
): MipsInstruction | CompileError {
  const op = opRaw.toUpperCase();
  const err = (msg: string) => createError(lineNo, 1, msg);

  if (op === 'NOP') {
    return { mnemonic: 'SLL', rd: 0, rt: 0, shamt: 0, labels, cLine: lineNo };
  }
  if (op === 'HALT') {
    return { mnemonic: 'BEQ', rs: 0, rt: 0, imm: -1, labels, cLine: lineNo };
  }
  if (op === 'MOVE' || op === 'MV') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} $rd, $rs`);
    const rd = parseMipsReg(ops[0]);
    const rs = parseMipsReg(ops[1]);
    if (rd === null || rs === null) return err(`Registro MIPS inválido en ${op}: ${ops.join(', ')}`);
    return { mnemonic: 'ADDU', rd, rs, rt: 0, labels, cLine: lineNo };
  }
  if (op === 'LI') {
    if (ops.length !== 2) return err('LI requiere 2 operandos: LI $rt, imm');
    const rt = parseMipsReg(ops[0]);
    const imm = parseIntLiteral(ops[1]);
    if (rt === null || imm === null) return err(`Operandos inválidos en LI: ${ops.join(', ')}`);
    if (imm >= -32768 && imm <= 32767) {
      return { mnemonic: 'ADDI', rt, rs: 0, imm, labels, cLine: lineNo };
    }
    if (imm >= 0 && imm <= 65535) {
      return { mnemonic: 'ORI', rt, rs: 0, imm, labels, cLine: lineNo };
    }
    return err(`El valor inmediato (${imm}) en LI excede el rango de 16 bits soportado en MIPS32.`);
  }
  if (op === 'NOT') {
    if (ops.length !== 2) return err('NOT requiere 2 operandos: NOT $rd, $rs');
    const rd = parseMipsReg(ops[0]);
    const rs = parseMipsReg(ops[1]);
    if (rd === null || rs === null) return err(`Registro MIPS inválido en NOT: ${ops.join(', ')}`);
    return { mnemonic: 'NOR', rd, rs, rt: 0, labels, cLine: lineNo };
  }
  if (op === 'NEG' || op === 'NEGU') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} $rd, $rt`);
    const rd = parseMipsReg(ops[0]);
    const rt = parseMipsReg(ops[1]);
    if (rd === null || rt === null) return err(`Registro MIPS inválido en ${op}: ${ops.join(', ')}`);
    return { mnemonic: 'SUBU', rd, rs: 0, rt, labels, cLine: lineNo };
  }
  if (op === 'B' || op === 'J') {
    if (ops.length !== 1) return err(`${op} requiere 1 operando: ${op} etiqueta`);
    const num = parseIntLiteral(ops[0]);
    return num !== null
      ? { mnemonic: 'BEQ', rs: 0, rt: 0, imm: num, labels, cLine: lineNo }
      : { mnemonic: 'BEQ', rs: 0, rt: 0, targetLabel: ops[0], labels, cLine: lineNo };
  }
  if (op === 'BEQZ' || op === 'BNEZ') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} $rs, etiqueta`);
    const rs = parseMipsReg(ops[0]);
    if (rs === null) return err(`Registro MIPS inválido en ${op}: ${ops[0]}`);
    const num = parseIntLiteral(ops[1]);
    const mnem: MipsMnemonic = op === 'BEQZ' ? 'BEQ' : 'BNE';
    return num !== null
      ? { mnemonic: mnem, rs, rt: 0, imm: num, labels, cLine: lineNo }
      : { mnemonic: mnem, rs, rt: 0, targetLabel: ops[1], labels, cLine: lineNo };
  }

  const spec = SUPPORTED_MIPS_ISA[op as MipsMnemonic];
  if (!spec) {
    return err(`Instrucción MIPS32 desconocida o no soportada: '${opRaw}'.`);
  }

  if (spec.tipo === 'R') {
    if (spec.isShiftImm) {
      if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} $rd, $rt, shamt`);
      const rd = parseMipsReg(ops[0]);
      const rt = parseMipsReg(ops[1]);
      const shamt = parseIntLiteral(ops[2]);
      if (rd === null || rt === null || shamt === null) {
        return err(`Operandos inválidos en ${op}: ${ops.join(', ')}`);
      }
      return { mnemonic: spec.mnemonic, rd, rt, shamt, labels, cLine: lineNo };
    }
    if (spec.isShiftVar) {
      if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} $rd, $rt, $rs`);
      const rd = parseMipsReg(ops[0]);
      const rt = parseMipsReg(ops[1]);
      const rs = parseMipsReg(ops[2]);
      if (rd === null || rt === null || rs === null) {
        return err(`Registro MIPS inválido en ${op}: ${ops.join(', ')}`);
      }
      return { mnemonic: spec.mnemonic, rd, rt, rs, labels, cLine: lineNo };
    }
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} $rd, $rs, $rt`);
    const rd = parseMipsReg(ops[0]);
    const rs = parseMipsReg(ops[1]);
    const rt = parseMipsReg(ops[2]);
    if (rd === null || rs === null || rt === null) {
      return err(`Registro MIPS inválido en ${op}: ${ops.join(', ')}`);
    }
    return { mnemonic: spec.mnemonic, rd, rs, rt, labels, cLine: lineNo };
  }

  if (spec.tipo === 'I') {
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} $rt, $rs, imm`);
    const rt = parseMipsReg(ops[0]);
    const rs = parseMipsReg(ops[1]);
    const imm = parseIntLiteral(ops[2]);
    if (rt === null || rs === null || imm === null) {
      return err(`Operandos inválidos en ${op}: ${ops.join(', ')}`);
    }
    return { mnemonic: spec.mnemonic, rt, rs, imm, labels, cLine: lineNo };
  }

  if (spec.tipo === 'L' || spec.tipo === 'S') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} $rt, offset($rs)`);
    const rt = parseMipsReg(ops[0]);
    const mem = parseMemOperandParen(ops[1], parseMipsReg);
    if (rt === null || !mem) {
      return err(`Formato de memoria inválido en ${op}: usa '${op} $rt, offset($rs)'`);
    }
    return { mnemonic: spec.mnemonic, rt, rs: mem.base, imm: mem.offset, labels, cLine: lineNo };
  }

  // B-Type
  if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} $rs, $rt, etiqueta`);
  const rs = parseMipsReg(ops[0]);
  const rt = parseMipsReg(ops[1]);
  if (rs === null || rt === null) {
    return err(`Registro MIPS inválido en ${op}: ${ops.join(', ')}`);
  }
  const num = parseIntLiteral(ops[2]);
  return num !== null
    ? { mnemonic: spec.mnemonic, rs, rt, imm: num, labels, cLine: lineNo }
    : { mnemonic: spec.mnemonic, rs, rt, targetLabel: ops[2], labels, cLine: lineNo };
}

function parseArmLine(
  opRaw: string,
  ops: string[],
  labels: string[],
  lineNo: number
): ArmInstruction | CompileError {
  const op = opRaw.toUpperCase();
  const err = (msg: string) => createError(lineNo, 1, msg);

  if (op === 'NOP') {
    return { mnemonic: 'MOV', rd: 0, rm: 0, labels, cLine: lineNo };
  }
  if (op === 'HALT') {
    return { mnemonic: 'B', imm: -2, labels, cLine: lineNo };
  }

  // Branch aliases
  const branchAlias: Record<string, ArmMnemonic> = {
    B: 'B',
    BEQ: 'BEQ',
    BNE: 'BNE',
    BHS: 'BHS',
    BCS: 'BHS',
    BLO: 'BLO',
    BCC: 'BLO',
    BHI: 'BHI',
    BLS: 'BLS',
    BGE: 'BGE',
    BLT: 'BLT',
    BGT: 'BGT',
    BLE: 'BLE',
  };
  if (op in branchAlias) {
    if (ops.length !== 1) return err(`${op} requiere 1 operando: ${op} etiqueta`);
    const num = parseIntLiteral(ops[0], true);
    return num !== null
      ? { mnemonic: branchAlias[op], imm: num, labels, cLine: lineNo }
      : { mnemonic: branchAlias[op], targetLabel: ops[0], labels, cLine: lineNo };
  }

  if (op === 'LDR' || op === 'STR') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} Rd, [Rn, #imm]`);
    const rd = parseArmReg(ops[0]);
    const mem = parseArmMemOperand(ops[1]);
    if (rd === null || !mem) {
      return err(`Formato de memoria inválido en ${op}: usa '${op} Rd, [Rn, #offset]' o '${op} Rd, [Rn]'`);
    }
    return { mnemonic: op, rd, rn: mem.base, imm: mem.offset, labels, cLine: lineNo };
  }

  if (op === 'MOV' || op === 'MOVI' || op === 'MVN' || op === 'MVNI') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} Rd, Rm_o_#imm`);
    const rd = parseArmReg(ops[0]);
    if (rd === null) return err(`Registro ARM inválido en ${op}: ${ops[0]}`);
    const isNeg = op.startsWith('MVN');
    const rm = parseArmReg(ops[1]);
    if (rm !== null && !op.endsWith('I')) {
      return { mnemonic: isNeg ? 'MVN' : 'MOV', rd, rm, labels, cLine: lineNo };
    }
    const imm = parseIntLiteral(ops[1], true);
    if (imm === null) return err(`Operando inválido en ${op}: ${ops[1]}`);
    return { mnemonic: isNeg ? 'MVNI' : 'MOVI', rd, imm, labels, cLine: lineNo };
  }

  if (op === 'CMP' || op === 'CMPI') {
    if (ops.length !== 2) return err(`${op} requiere 2 operandos: ${op} Rn, Rm_o_#imm`);
    const rn = parseArmReg(ops[0]);
    if (rn === null) return err(`Registro ARM inválido en ${op}: ${ops[0]}`);
    const rm = parseArmReg(ops[1]);
    if (rm !== null && op === 'CMP') {
      return { mnemonic: 'CMP', rn, rm, labels, cLine: lineNo };
    }
    const imm = parseIntLiteral(ops[1], true);
    if (imm === null) return err(`Operando inválido en ${op}: ${ops[1]}`);
    return { mnemonic: 'CMPI', rn, imm, labels, cLine: lineNo };
  }

  if (op === 'RSB' || op === 'RSBI') {
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} Rd, Rn, #imm`);
    const rd = parseArmReg(ops[0]);
    const rn = parseArmReg(ops[1]);
    const imm = parseIntLiteral(ops[2], true);
    if (rd === null || rn === null || imm === null) {
      return err(`Operandos inválidos en ${op}: ${ops.join(', ')}`);
    }
    return { mnemonic: 'RSBI', rd, rn, imm, labels, cLine: lineNo };
  }

  if (
    op === 'LSL' ||
    op === 'LSLI' ||
    op === 'LSR' ||
    op === 'LSRI' ||
    op === 'ASR' ||
    op === 'ASRI'
  ) {
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} Rd, Rm, Rs_o_#shamt`);
    const rd = parseArmReg(ops[0]);
    const rm = parseArmReg(ops[1]);
    if (rd === null || rm === null) return err(`Registro ARM inválido en ${op}: ${ops.join(', ')}`);
    const baseOp = op.slice(0, 3) as 'LSL' | 'LSR' | 'ASR';
    const rs = parseArmReg(ops[2]);
    if (rs !== null && !op.endsWith('I')) {
      return { mnemonic: baseOp, rd, rm, rs, labels, cLine: lineNo };
    }
    const imm = parseIntLiteral(ops[2], true);
    if (imm === null) return err(`Desplazamiento inválido en ${op}: ${ops[2]}`);
    return { mnemonic: `${baseOp}I` as ArmMnemonic, rd, rm, imm, labels, cLine: lineNo };
  }

  const dpMap: Record<string, { reg: ArmMnemonic; imm: ArmMnemonic }> = {
    ADD: { reg: 'ADD', imm: 'ADDI' },
    ADDI: { reg: 'ADD', imm: 'ADDI' },
    SUB: { reg: 'SUB', imm: 'SUBI' },
    SUBI: { reg: 'SUB', imm: 'SUBI' },
    AND: { reg: 'AND', imm: 'ANDI' },
    ANDI: { reg: 'AND', imm: 'ANDI' },
    ORR: { reg: 'ORR', imm: 'ORRI' },
    OR: { reg: 'ORR', imm: 'ORRI' },
    ORRI: { reg: 'ORR', imm: 'ORRI' },
    EOR: { reg: 'EOR', imm: 'EORI' },
    XOR: { reg: 'EOR', imm: 'EORI' },
    EORI: { reg: 'EOR', imm: 'EORI' },
  };
  if (op in dpMap) {
    if (ops.length !== 3) return err(`${op} requiere 3 operandos: ${op} Rd, Rn, Rm_o_#imm`);
    const rd = parseArmReg(ops[0]);
    const rn = parseArmReg(ops[1]);
    if (rd === null || rn === null) return err(`Registro ARM inválido en ${op}: ${ops.join(', ')}`);
    const entry = dpMap[op];
    const rm = parseArmReg(ops[2]);
    if (rm !== null && !op.endsWith('I')) {
      return { mnemonic: entry.reg, rd, rn, rm, labels, cLine: lineNo };
    }
    const imm = parseIntLiteral(ops[2], true);
    if (imm === null) return err(`Operando inválido en ${op}: ${ops[2]}`);
    return { mnemonic: entry.imm, rd, rn, imm, labels, cLine: lineNo };
  }

  return err(`Instrucción ARM32 desconocida o no soportada: '${opRaw}'.`);
}

export function parseCustomAssembly(
  source: string,
  arch: TargetArch
): CustomAsmParseResult {
  const errores: CompileError[] = [];
  const items: ParsedItem[] = [];
  const rawLines = source.split(/\r?\n/);

  let pendingLabels: string[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    let cleaned = stripLineComment(rawLines[i], arch);
    if (!cleaned) continue;

    // Extract one or more leading labels: "loop:"
    while (true) {
      const labelMatch = /^([A-Za-z_.$][A-Za-z0-9_.$]*)\s*:\s*(.*)$/.exec(cleaned);
      if (!labelMatch) break;
      pendingLabels.push(labelMatch[1]);
      cleaned = labelMatch[2].trim();
    }

    if (!cleaned) continue;

    const labelsForInstr = pendingLabels;
    pendingLabels = [];

    // Raw 32-bit hex machine word (e.g. 0x00500093 or 00500093)
    const hexMatch = /^(?:0[xX])?([0-9a-fA-F]{8})$/.exec(cleaned);
    if (hexMatch) {
      const word = parseInt(hexMatch[1], 16) >>> 0;
      items.push({ kind: 'rawWord', word, labels: labelsForInstr, lineNo });
      continue;
    }

    // Parse mnemonic + operands
    const firstSpace = cleaned.search(/\s/);
    const opRaw = firstSpace === -1 ? cleaned : cleaned.slice(0, firstSpace);
    const rest = firstSpace === -1 ? '' : cleaned.slice(firstSpace + 1).trim();
    const ops = rest ? splitOperands(rest) : [];

    if (arch === 'riscv') {
      const res = parseRiscvLine(opRaw, ops, labelsForInstr, lineNo);
      if ('mensaje' in res) errores.push(res);
      else items.push({ kind: 'riscv', instr: res, lineNo });
    } else if (arch === 'mips') {
      const res = parseMipsLine(opRaw, ops, labelsForInstr, lineNo);
      if ('mensaje' in res) errores.push(res);
      else items.push({ kind: 'mips', instr: res, lineNo });
    } else {
      const res = parseArmLine(opRaw, ops, labelsForInstr, lineNo);
      if ('mensaje' in res) errores.push(res);
      else items.push({ kind: 'arm', instr: res, lineNo });
    }
  }

  // If labels remain at EOF with no following instruction, attach them to an architecture HALT
  if (pendingLabels.length > 0) {
    const eofLine = Math.max(1, rawLines.length);
    if (arch === 'riscv') {
      items.push({
        kind: 'riscv',
        instr: { mnemonic: 'BEQ', rs1: 0, rs2: 0, imm: 0, labels: pendingLabels, cLine: eofLine },
        lineNo: eofLine,
      });
    } else if (arch === 'mips') {
      items.push({
        kind: 'mips',
        instr: { mnemonic: 'BEQ', rs: 0, rt: 0, imm: -1, labels: pendingLabels, cLine: eofLine },
        lineNo: eofLine,
      });
    } else {
      items.push({
        kind: 'arm',
        instr: { mnemonic: 'B', imm: -2, labels: pendingLabels, cLine: eofLine },
        lineNo: eofLine,
      });
    }
  }

  if (items.length === 0 && errores.length === 0) {
    errores.push(
      createError(
        1,
        1,
        'Escribe al menos una instrucción en ensamblador o una palabra hexadecimal de 32 bits.'
      )
    );
  }

  if (items.length > MAX_CUSTOM_INSTRUCTIONS) {
    errores.push(
      createError(
        1,
        1,
        `El programa tiene ${items.length} instrucciones y excede el máximo de ${MAX_CUSTOM_INSTRUCTIONS} para simulación interactiva.`
      )
    );
  }

  // Pass 1: Label table
  const labelMap = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const pc = i * 4;
    const item = items[i];
    const labels =
      item.kind === 'rawWord' ? item.labels : item.instr.labels ?? [];
    for (const lbl of labels) {
      if (labelMap.has(lbl)) {
        errores.push(
          createError(item.lineNo, 1, `La etiqueta '${lbl}' está definida más de una vez.`)
        );
      } else {
        labelMap.set(lbl, pc);
      }
    }
  }

  if (errores.length > 0) {
    return { ok: false, listado: [], errores };
  }

  // Pass 2: Resolve branch offsets & encode/decode
  const listado: AssembledLine[] = [];

  for (let i = 0; i < items.length; i++) {
    const pc = i * 4;
    const item = items[i];

    try {
      if (item.kind === 'rawWord') {
        const decoded: DecodedInstruction =
          arch === 'riscv'
            ? (decodeRiscvFields(item.word) as unknown as DecodedInstruction)
            : arch === 'mips'
            ? decodeMipsFields(item.word)
            : decodeArmFields(item.word);
        listado.push({
          index: i,
          pc,
          pcHex: `0x${pc.toString(16).padStart(2, '0')}`,
          word: item.word,
          hex: toHex32(item.word),
          tipo: decoded.tipo,
          mnemonic: decoded.mnemonic,
          asmText: formatDecodedAsmFallback(arch, decoded),
          labels: item.labels,
          decoded,
        });
      } else if (item.kind === 'riscv') {
        const instr = { ...item.instr };
        const spec = RISCV_ISA[instr.mnemonic];
        if (spec.tipo === 'B' && instr.targetLabel !== undefined) {
          const targetPc = labelMap.get(instr.targetLabel);
          if (targetPc === undefined) {
            errores.push(
              createError(item.lineNo, 1, `Etiqueta de salto '${instr.targetLabel}' no encontrada.`)
            );
            continue;
          }
          instr.imm = targetPc - pc;
        }
        const word = encodeRiscvInstruction(instr);
        const decoded = decodeRiscvFields(word) as unknown as DecodedInstruction;
        listado.push({
          index: i,
          pc,
          pcHex: `0x${pc.toString(16).padStart(2, '0')}`,
          word,
          hex: toHex32(word),
          tipo: spec.tipo,
          mnemonic: instr.mnemonic,
          asmText: formatRiscvAsmText(instr),
          labels: instr.labels ?? [],
          targetLabel: instr.targetLabel,
          decoded,
        });
      } else if (item.kind === 'mips') {
        const instr = { ...item.instr };
        const spec = SUPPORTED_MIPS_ISA[instr.mnemonic];
        if (spec.tipo === 'B' && instr.targetLabel !== undefined) {
          const targetPc = labelMap.get(instr.targetLabel);
          if (targetPc === undefined) {
            errores.push(
              createError(item.lineNo, 1, `Etiqueta de salto '${instr.targetLabel}' no encontrada.`)
            );
            continue;
          }
          instr.imm = (targetPc - (pc + 4)) / 4;
        }
        const word = encodeMipsInstruction(instr);
        const decoded = decodeMipsFields(word);
        listado.push({
          index: i,
          pc,
          pcHex: `0x${pc.toString(16).padStart(2, '0')}`,
          word,
          hex: toHex32(word),
          tipo: spec.tipo,
          mnemonic: instr.mnemonic,
          asmText: formatMipsAsmText(instr),
          labels: instr.labels ?? [],
          targetLabel: instr.targetLabel,
          decoded,
        });
      } else {
        const instr = { ...item.instr };
        const spec = SUPPORTED_ARM_ISA[instr.mnemonic];
        if (spec.tipo === 'B' && instr.targetLabel !== undefined) {
          const targetPc = labelMap.get(instr.targetLabel);
          if (targetPc === undefined) {
            errores.push(
              createError(item.lineNo, 1, `Etiqueta de salto '${instr.targetLabel}' no encontrada.`)
            );
            continue;
          }
          instr.imm = (targetPc - (pc + 8)) / 4;
        }
        const word = encodeArmInstruction(instr);
        const decoded = decodeArmFields(word);
        listado.push({
          index: i,
          pc,
          pcHex: `0x${pc.toString(16).padStart(2, '0')}`,
          word,
          hex: toHex32(word),
          tipo: spec.tipo,
          mnemonic: instr.mnemonic,
          asmText: formatArmAsmText(instr),
          labels: instr.labels ?? [],
          targetLabel: instr.targetLabel,
          decoded,
        });
      }
    } catch (e) {
      errores.push(
        createError(item.lineNo, 1, e instanceof Error ? e.message : String(e))
      );
    }
  }

  return {
    ok: errores.length === 0,
    listado: errores.length === 0 ? listado : [],
    errores,
  };
}

export function getDefaultCustomAsm(arch: TargetArch): string {
  if (arch === 'riscv') {
    return `# Ejemplo RISC-V libre: suma 1 + 2 + 3 + 4 + 5 y guarda en RAM[0]
ADDI x10, x0, 5      # contador n = 5
ADDI x11, x0, 0      # acumulador suma = 0
loop:
ADD  x11, x11, x10   # suma += n
ADDI x10, x10, -1    # n--
BNE  x10, x0, loop   # repetir mientras n != 0
SW   x11, 0(x0)      # guardar resultado en RAM[0]`;
  }
  if (arch === 'mips') {
    return `# Ejemplo MIPS32 libre: suma 1 + 2 + 3 + 4 + 5 y guarda en RAM[0]
ADDI $s0, $zero, 5   # contador n = 5
ADDI $s1, $zero, 0   # acumulador suma = 0
loop:
ADD  $s1, $s1, $s0   # suma += n
ADDI $s0, $s0, -1    # n--
BNE  $s0, $zero, loop
SW   $s1, 0($zero)   # guardar resultado en RAM[0]`;
  }
  return `; Ejemplo ARM32 libre: suma 1 + 2 + 3 + 4 + 5 y guarda en RAM[0]
MOV R0, #5           ; contador n = 5
MOV R1, #0           ; acumulador suma = 0
loop:
ADD R1, R1, R0       ; suma += n
SUB R0, R0, #1       ; n--
CMP R0, #0           ; actualizar banderas CPSR
BNE loop             ; repetir mientras Z == 0
STR R1, [R12, #0]    ; guardar resultado en RAM[0]`;
}

export function formatListadoToEditableAsm(listado: AssembledLine[]): string {
  const lines: string[] = [];
  for (const item of listado) {
    for (const lbl of item.labels) {
      lines.push(`${lbl}:`);
    }
    lines.push(item.asmText.trim());
  }
  return lines.join('\n');
}
