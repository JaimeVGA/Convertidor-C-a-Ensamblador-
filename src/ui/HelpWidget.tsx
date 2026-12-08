import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  Code2,
  Cpu,
  FileCode2,
  HelpCircle,
  Layers,
  SlidersHorizontal,
  X,
  Binary,
  ArrowUpRight,
} from 'lucide-react';
import type { ArchMetadata } from '../compiler/types';

interface HelpWidgetProps {
  archMeta: ArchMetadata;
  onOpenDocs: () => void;
  onOpenTutorial: () => void;
}

type HelpTab = 'uso' | 'opciones';

const USAGE_STEPS = [
  {
    num: '01',
    title: 'Escribe o carga tu código en C',
    desc: 'Usa variables enteras (int / unsigned), operaciones (+, -, &, |, ^, <<, >>), comparaciones y flujo con if / else y while. Las variables sin valor inicial (ej. int n;) se leen desde la RAM al iniciar.',
  },
  {
    num: '02',
    title: 'Elige arquitectura y tamaño de ROM',
    desc: 'En la barra superior del compilador alterna entre RISC-V (verde), MIPS32 (azul, con selector ADD/SUB/ADDI vs ADDU/SUBU/ADDIU) y ARM32 (morado). Ajusta la ROM VHDL entre 32 y 256 palabras.',
  },
  {
    num: '03',
    title: 'Inspecciona y descarga el VHDL',
    desc: 'Revisa el ensamblador y el hexadecimal de 32 bits, explora los campos binarios o entra a Memoria VHDL para copiar o descargar instruction_memory.vhdl (Active-HDL) y programa.txt.',
  },
  {
    num: '04',
    title: 'Verifica en el Simulador integrado',
    desc: 'Abre la pestaña Simulador en la barra superior, asigna los valores iniciales en RAM para tus variables de entrada y ejecuta ciclo a ciclo hasta la etiqueta fin: para comprobar registros y banderas.',
  },
];

const APP_OPTIONS = [
  {
    icon: Code2,
    color: 'text-[#9c9af2]',
    title: 'Editor C y Mapa de Símbolos',
    desc: 'Editor con resaltado y diagnósticos en vivo. Muestra qué registro físico y dirección de RAM (0, 4, 8…) recibe cada variable declarada.',
  },
  {
    icon: Layers,
    color: 'text-[#9c9af2]',
    title: 'Ensamblador + Hex (32b)',
    desc: 'Lista cada instrucción con índice de ROM, dirección PC, palabra hexadecimal copiable con un clic, tipo (R, I, L, S, B), etiqueta y línea de C.',
  },
  {
    icon: Binary,
    color: 'text-[#fa3abf]',
    title: 'Campos (R/I/L/S/B)',
    desc: 'Desglose bit a bit de cada instrucción de 32 bits (opcode, cond, registros, funct e inmediatos codificados).',
  },
  {
    icon: FileCode2,
    color: 'text-[var(--accent)]',
    title: 'Memoria VHDL y programa.txt',
    desc: 'Genera la entidad instruction_memory combinacional lista para Active-HDL y el listado plano hexadecimal, con botones para copiar y descargar.',
  },
  {
    icon: HelpCircle,
    color: 'text-[#d9f07c]',
    title: 'Pestaña ISA',
    desc: 'Catálogo completo de las instrucciones soportadas por la arquitectura seleccionada y su descripción.',
  },
  {
    icon: SlidersHorizontal,
    color: 'text-[var(--accent)]',
    title: 'Barra de Configuración',
    desc: 'Selector de arquitectura (cambia el tema visual), modo aritmético de MIPS (ADD vs ADDU), profundidad de ROM VHDL y códigos de prueba precargados sobre el editor.',
  },
  {
    icon: Cpu,
    color: 'text-[var(--accent)]',
    title: 'Simulador Integrado y Datapath',
    desc: 'Edita entradas en RAM, ejecuta hasta 100,000 ciclos, revisa registros y banderas CPSR en ARM32, y explora los diagramas interactivos ciclo a ciclo de RISC-V, MIPS32 y ARM32.',
  },
  {
    icon: BookOpen,
    color: 'text-[#fa3abf]',
    title: 'Info y Repositorio',
    desc: 'Documentación detallada del mapeo hardware por ISA y acceso directo al repositorio del proyecto en GitHub.',
  },
];

export const HelpWidget: React.FC<HelpWidgetProps> = ({
  archMeta,
  onOpenDocs,
  onOpenTutorial,
}) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<HelpTab>('uso');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40">
      <AnimatePresence>
        {open && (
          <motion.div
            id="vga-help-popover"
            role="dialog"
            aria-label="Ayuda del compilador Articompiler"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="fixed bottom-[68px] sm:bottom-[80px] right-4 sm:right-6 w-[calc(100vw-2rem)] sm:w-[430px] max-h-[72vh] flex flex-col bg-[#1c1e21] border border-[#3b3e45] rounded-[4px] overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#121317] border-b border-[#272a2e]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)] shrink-0" />
                <span className="font-mono text-[13px] font-semibold text-[#e5e7eb] truncate">
                  Guía de Uso — Articompiler
                </span>
                <span className="px-2 py-0.2 rounded-full bg-[#1c1e21] border border-[#272a2e] text-[11px] font-mono text-[var(--accent)] shrink-0">
                  {archMeta.shortName}
                </span>
              </div>
              <button
                onClick={() => setOpen(false)}
                aria-label="Cerrar ayuda"
                className="p-1 rounded-[4px] text-[#878c99] hover:text-[#e5e7eb] hover:bg-[#272a2e] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 px-3 py-2 bg-[#121317] border-b border-[#272a2e]">
              <button
                onClick={() => setTab('uso')}
                className={`flex-1 py-1.5 px-3 rounded-[4px] text-[12px] font-mono transition-colors ${
                  tab === 'uso'
                    ? 'bg-[#1c1e21] text-[var(--accent)] border border-[#3b3e45] font-semibold'
                    : 'text-[#878c99] hover:text-[#e5e7eb]'
                }`}
              >
                Cómo usar
              </button>
              <button
                onClick={() => setTab('opciones')}
                className={`flex-1 py-1.5 px-3 rounded-[4px] text-[12px] font-mono transition-colors ${
                  tab === 'opciones'
                    ? 'bg-[#1c1e21] text-[var(--accent)] border border-[#3b3e45] font-semibold'
                    : 'text-[#878c99] hover:text-[#e5e7eb]'
                }`}
              >
                Opciones disponibles
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-[#1c1e21]">
              {tab === 'uso' ? (
                <div className="space-y-2.5">
                  {USAGE_STEPS.map((step) => (
                    <div
                      key={step.num}
                      className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1"
                    >
                      <div className="flex items-center gap-2 font-mono text-[12px]">
                        <span className="px-1.5 py-0.2 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] font-bold">
                          {step.num}
                        </span>
                        <h3 className="font-semibold text-[#e5e7eb]">{step.title}</h3>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed pl-0.5">
                        {step.desc}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {APP_OPTIONS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.title}
                        className="p-2.5 rounded-[4px] bg-[#121317] border border-[#272a2e] flex items-start gap-2.5"
                      >
                        <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${item.color}`} />
                        <div className="min-w-0">
                          <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                            {item.title}
                          </h4>
                          <p className="text-[12px] text-[#878c99] leading-snug mt-0.5">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-[#121317] border-t border-[#272a2e] text-[11px] font-mono">
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenTutorial();
                }}
                className="inline-flex items-center gap-1 text-[#d7d9dd] hover:text-[var(--accent)] hover:underline font-medium"
              >
                <span>Tutorial completo</span>
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenDocs();
                }}
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline font-medium"
              >
                <span>Ver documentación técnica</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Circular Help Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? 'Cerrar ayuda' : 'Abrir ayuda'}
        aria-expanded={open}
        aria-controls="vga-help-popover"
        title="Ayuda y guía de uso"
        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center border transition-all duration-200 ${
          open
            ? 'bg-[var(--accent)] text-[#121317] border-[var(--accent)] shadow-[0_0_20px_var(--accent-glow)]'
            : 'bg-[#121317]/95 text-[var(--accent)] border-[var(--accent-border)] hover:bg-[var(--accent)] hover:text-[#121317] shadow-[0_0_16px_var(--accent-soft)]'
        }`}
      >
        {open ? (
          <X className="w-5 h-5" />
        ) : (
          <span className="font-display font-bold text-[20px] leading-none">?</span>
        )}
      </button>
    </div>
  );
};
