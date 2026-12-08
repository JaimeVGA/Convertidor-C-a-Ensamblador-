import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Binary,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  FileCode2,
  Github,
  HelpCircle,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { ArchMetadata } from '../compiler/types';

export const TUTORIAL_STORAGE_KEY = 'vga_hide_tutorial';

interface WelcomeTutorialModalProps {
  isOpen: boolean;
  archMeta: ArchMetadata;
  onClose: () => void;
  onGoToPage: (page: 'compiler' | 'simulator' | 'docs') => void;
}

interface TutorialSectionMeta {
  id: string;
  num: string;
  shortTitle: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TUTORIAL_SECTIONS: TutorialSectionMeta[] = [
  {
    id: 'inicio',
    num: '01',
    shortTitle: 'Inicio y Flujo',
    title: 'Bienvenido a Articompiler',
    subtitle: 'De código C de 32 bits a ensamblador, memoria ROM VHDL y simulación visual ciclo a ciclo.',
    icon: Sparkles,
  },
  {
    id: 'arquitecturas',
    num: '02',
    shortTitle: 'Arquitectura y ROM',
    title: 'Selector de Arquitectura, ROM VHDL y Ejemplos',
    subtitle: 'Barra de configuración ubicada justo arriba del editor de C y debajo de la barra superior.',
    icon: SlidersHorizontal,
  },
  {
    id: 'editor',
    num: '03',
    shortTitle: 'Editor C y Símbolos',
    title: 'Editor de Código C, Variables y Diagnósticos',
    subtitle: 'Reglas del subconjunto C soportado, entradas en RAM y mapa de registros físicos.',
    icon: Code2,
  },
  {
    id: 'salidas',
    num: '04',
    shortTitle: 'Salidas y VHDL',
    title: 'Ensamblador, Campos Binarios, Memoria VHDL e ISA',
    subtitle: 'Cuatro vistas sincronizadas en el panel derecho para auditar cada palabra de 32 bits.',
    icon: FileCode2,
  },
  {
    id: 'simulador',
    num: '05',
    shortTitle: 'Simulador y Datapath',
    title: 'Simulador de Hardware y Diagrama Interactivo',
    subtitle: 'Ejecución paso a paso de RAM, banco de registros y flujo eléctrico del procesador.',
    icon: Cpu,
  },
  {
    id: 'navegacion',
    num: '06',
    shortTitle: 'Info y Ayuda',
    title: 'Documentación Técnica, Botón de Ayuda y Navegación',
    subtitle: 'Dónde consultar referencias rápidas, abrir este tutorial de nuevo o ir al repositorio.',
    icon: BookOpen,
  },
];

export const WelcomeTutorialModal: React.FC<WelcomeTutorialModalProps> = ({
  isOpen,
  archMeta,
  onClose,
  onGoToPage,
}) => {
  const [activeStep, setActiveStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (isOpen) {
      setActiveStep(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const handleToggleDontShow = (checked: boolean) => {
    setDontShowAgain(checked);
    try {
      if (checked) {
        localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
      } else {
        localStorage.removeItem(TUTORIAL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access failures in restricted environments
    }
  };

  const currentSection = TUTORIAL_SECTIONS[activeStep] ?? TUTORIAL_SECTIONS[0];
  const isFirst = activeStep === 0;
  const isLast = activeStep === TUTORIAL_SECTIONS.length - 1;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="vga-tutorial-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-sm"
        >
          <motion.div
            key="vga-tutorial-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vga-tutorial-title"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="w-full max-w-[860px] max-h-[88vh] flex flex-col bg-[#1c1e21] border border-[#3b3e45] rounded-[4px] overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#121317] border-b border-[#272a2e] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex items-center justify-center w-6 h-6 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] shrink-0">
                  <Play className="w-3.5 h-3.5 fill-[var(--accent)] text-[var(--accent)]" />
                </span>
                <h2
                  id="vga-tutorial-title"
                  className="font-display font-semibold text-[15px] sm:text-[17px] text-[#e5e7eb] truncate"
                >
                  Tutorial Completo — Articompiler
                </h2>
                <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-[#1c1e21] border border-[#272a2e] text-[11px] font-mono text-[var(--accent)] shrink-0">
                  {archMeta.shortName}
                </span>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] font-mono text-[11px] text-[#878c99]">
                  Paso <strong className="text-[var(--accent)]">{activeStep + 1}</strong> de{' '}
                  {TUTORIAL_SECTIONS.length}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar tutorial"
                  className="p-1.5 rounded-[4px] text-[#878c99] hover:text-[#e5e7eb] hover:bg-[#272a2e] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Responsive Body: Left Index + Main Content */}
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Step Navigation */}
              <nav
                aria-label="Secciones del tutorial"
                className="md:w-[235px] shrink-0 bg-[#121317] border-b md:border-b-0 md:border-r border-[#272a2e] p-2.5 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto no-scrollbar"
              >
                {TUTORIAL_SECTIONS.map((sec, idx) => {
                  const Icon = sec.icon;
                  const active = idx === activeStep;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setActiveStep(idx)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-[4px] text-left transition-colors shrink-0 md:shrink md:w-full border ${
                        active
                          ? 'bg-[#1c1e21] border-[var(--accent-border)] text-[#e5e7eb]'
                          : 'bg-transparent border-transparent text-[#878c99] hover:text-[#e5e7eb] hover:bg-[#1c1e21]/60'
                      }`}
                    >
                      <span
                        className={`px-1.5 py-0.5 rounded-[4px] font-mono text-[10px] font-bold border shrink-0 ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                            : 'bg-[#1c1e21] text-[#878c99] border-[#272a2e]'
                        }`}
                      >
                        {sec.num}
                      </span>
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          active ? 'text-[var(--accent)]' : 'text-[#878c99]'
                        }`}
                      />
                      <span className="font-mono text-[12px] whitespace-nowrap md:whitespace-normal leading-tight">
                        {sec.shortTitle}
                      </span>
                    </button>
                  );
                })}
              </nav>

              {/* Step Content */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-[#1c1e21]">
                {/* Section Banner */}
                <div className="pb-3 border-b border-[#272a2e] space-y-1">
                  <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-[var(--accent)]">
                    <span>Sección {currentSection.num}</span>
                  </div>
                  <h3 className="font-display font-medium text-[19px] sm:text-[22px] text-[#e5e7eb]">
                    {currentSection.title}
                  </h3>
                  <p className="text-[13px] text-[#878c99] leading-relaxed">
                    {currentSection.subtitle}
                  </p>
                </div>

                {/* STEP 0: Inicio y Flujo General */}
                {activeStep === 0 && (
                  <div className="space-y-3.5">
                    <div className="p-3.5 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-2">
                      <p className="text-[13px] text-[#d7d9dd] leading-relaxed">
                        <strong className="text-[#e5e7eb]">Articompiler</strong> es un compilador y simulador
                        didáctico orientado a arquitectura de computadoras de 32 bits. Toma un
                        programa escrito en <strong className="text-[var(--accent)]">C</strong> y
                        genera en tiempo real código ensamblador, palabras máquina hexadecimales
                        exactas, una memoria <code className="font-mono text-[var(--accent)]">instruction_memory</code>{' '}
                        en <strong className="text-[#e5e7eb]">VHDL</strong> para{' '}
                        <strong className="text-[#e5e7eb]">Active-HDL</strong> y una traza visual
                        del procesador.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {[
                        {
                          step: '1. Configurar y escribir C',
                          detail:
                            'Selecciona RISC-V, MIPS32 o ARM32 arriba del editor, define la profundidad ROM y escribe o carga un ejemplo en C.',
                        },
                        {
                          step: '2. Revisar Hex, Campos y VHDL',
                          detail:
                            'Inspecciona cada instrucción R/I/L/S/B, copia sus palabras hexadecimales o descarga el archivo .vhdl y programa.txt.',
                        },
                        {
                          step: '3. Simular RAM y registros',
                          detail:
                            'Cambia a la pestaña Simulador, asigna valores a las variables de entrada en RAM y comprueba el resultado final.',
                        },
                        {
                          step: '4. Ver Datapath ciclo a ciclo',
                          detail:
                            'Reproduce el recorrido eléctrico del procesador viendo señales de control activas, multiplexores, ALU, memoria y saltos.',
                        },
                      ].map((card) => (
                        <div
                          key={card.step}
                          className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1"
                        >
                          <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[var(--accent)]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{card.step}</span>
                          </div>
                          <p className="text-[12px] text-[#878c99] leading-relaxed">
                            {card.detail}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* STEP 1: Selector de Arquitectura y Opciones */}
                {activeStep === 1 && (
                  <div className="space-y-3">
                    <p className="text-[13px] text-[#d7d9dd] leading-relaxed">
                      La barra{' '}
                      <span className="font-mono text-[var(--accent)]">
                        Configuración de Arquitectura & Código de Prueba
                      </span>{' '}
                      ahora se encuentra directamente{' '}
                      <strong className="text-[#e5e7eb]">debajo de la navbar y arriba del editor</strong>{' '}
                      para cambiar de ensamblador al instante antes de programar:
                    </p>

                    <div className="space-y-2.5">
                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#a8ff53]">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#a8ff53]" />
                            RISC-V (RV32I — Tema Verde)
                          </span>
                          <span className="font-mono text-[11px] text-[#878c99]">29 instrucciones</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          32 registros (<code className="font-mono text-[#d7d9dd]">x0</code> fijo en
                          0, <code className="font-mono text-[#d7d9dd]">x1–x15</code> variables,{' '}
                          <code className="font-mono text-[#d7d9dd]">x16–x31</code> temporales) con
                          inmediatos de 12 bits con signo (<code className="font-mono text-[#d7d9dd]">-2048..2047</code>).
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#38bdf8]">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" />
                            MIPS32 (Tema Azul)
                          </span>
                          <span className="font-mono text-[11px] text-[#878c99]">27 instrucciones</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          32 registros (<code className="font-mono text-[#d7d9dd]">$zero</code>,{' '}
                          <code className="font-mono text-[#d7d9dd]">$s0–$s7</code> variables,{' '}
                          <code className="font-mono text-[#d7d9dd]">$t0–$t9</code> temporales). Al
                          seleccionarlo aparece el selector de aritmética{' '}
                          <code className="font-mono text-[#38bdf8]">ADD / SUB / ADDI</code> (con
                          signo) vs <code className="font-mono text-[#38bdf8]">ADDU / SUBU / ADDIU</code>{' '}
                          (sin signo).
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#c084fc]">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#c084fc]" />
                            ARM32 / A32 (Tema Morado)
                          </span>
                          <span className="font-mono text-[11px] text-[#878c99]">36 formas</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          16 registros (<code className="font-mono text-[#d7d9dd]">R0–R7</code>{' '}
                          variables, <code className="font-mono text-[#d7d9dd]">R8–R11</code>{' '}
                          temporales, <code className="font-mono text-[#d7d9dd]">R12</code> base RAM,{' '}
                          <code className="font-mono text-[#d7d9dd]">R15/PC</code> con desfase{' '}
                          <code className="font-mono text-[#d7d9dd]">PC+8</code>), banderas{' '}
                          <code className="font-mono text-[#d7d9dd]">CPSR (N, Z, C, V)</code>, Barrel
                          Shifter y validación de constantes rotadas de 8 bits.
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] flex flex-col sm:flex-row gap-3">
                        <div className="flex-1">
                          <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                            Profundidad ROM VHDL
                          </h4>
                          <p className="text-[12px] text-[#878c99] mt-0.5 leading-relaxed">
                            Configura la ROM entre <strong className="text-[#d7d9dd]">32, 64, 128 o 256</strong>{' '}
                            palabras y ajusta automáticamente el rango de bits de dirección en VHDL (p. ej.{' '}
                            <code className="font-mono text-[#d7d9dd]">addr 6..2</code>).
                          </p>
                        </div>
                        <div className="flex-1">
                          <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                            Ejemplos Precargados
                          </h4>
                          <p className="text-[12px] text-[#878c99] mt-0.5 leading-relaxed">
                            Incluye 5 programas listos: Conjetura de Collatz, Suma 1..n, MCD Euclides,
                            conteo de bits y máximo/valor absoluto.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 2: Editor de Código C y Símbolos */}
                {activeStep === 2 && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                        <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                          Tipos y Variables de Entrada
                        </h4>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Usa <code className="font-mono text-[var(--accent)]">int</code> (entero con
                          signo 32b) o{' '}
                          <code className="font-mono text-[var(--accent)]">unsigned</code> (32b sin
                          signo).
                        </p>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Si declaras sin inicializar (<code className="font-mono text-[#d7d9dd]">int n;</code>),
                          el compilador genera una lectura desde RAM para que puedas probar distintos
                          valores en el Simulador.
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                        <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                          Operadores y Control de Flujo
                        </h4>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Aritméticos y bit a bit:{' '}
                          <code className="font-mono text-[#d7d9dd]">+ - &amp; | ^ ~ &lt;&lt; &gt;&gt;</code>{' '}
                          y negativo unario <code className="font-mono text-[#d7d9dd]">-x</code>.
                        </p>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Comparaciones{' '}
                          <code className="font-mono text-[#d7d9dd]">== != &lt; &lt;= &gt; &gt;=</code>{' '}
                          dentro de bloques <code className="font-mono text-[var(--accent)]">if / else</code>{' '}
                          y <code className="font-mono text-[var(--accent)]">while</code>.
                        </p>
                      </div>
                    </div>

                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <h4 className="font-mono text-[12px] font-semibold text-[#e5e7eb]">
                        Mapa de Símbolos, Resaltado Cruzado y Errores en Vivo
                      </h4>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Debajo del editor puedes ver exactamente qué registro físico y qué dirección de
                        memoria de datos (<code className="font-mono text-[#d7d9dd]">RAM[0], RAM[4], RAM[8]…</code>)
                        ocupa cada variable. Al pasar el cursor sobre una instrucción del listado, se
                        ilumina la línea de C correspondiente y, si un literal o límite supera la ISA
                        (por ejemplo en ARM32), el panel de errores muestra el diagnóstico al instante.
                      </p>
                    </div>
                  </div>
                )}

                {/* STEP 3: Ensamblador, Campos, VHDL e ISA */}
                {activeStep === 3 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#9c9af2]">
                        <Layers className="w-4 h-4 shrink-0" />
                        <span>Ensamblador + Hex</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Muestra el índice de ROM, dirección <code className="font-mono text-[#d7d9dd]">PC</code>,
                        mnemónico ensamblador, etiqueta, tipo de formato (<code className="font-mono text-[#d7d9dd]">R/I/L/S/B</code>)
                        y palabra hexadecimal de 32 bits copiable con un clic.
                      </p>
                    </div>

                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#fa3abf]">
                        <Binary className="w-4 h-4 shrink-0" />
                        <span>Campos (R/I/L/S/B)</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Desglose bit a bit (<code className="font-mono text-[#d7d9dd]">31..0</code>) de
                        cada palabra compilada: <code className="font-mono text-[#d7d9dd]">opcode</code>,{' '}
                        <code className="font-mono text-[#d7d9dd]">cond</code>, registros origen/destino,{' '}
                        <code className="font-mono text-[#d7d9dd]">funct</code> e inmediatos reales codificados.
                      </p>
                    </div>

                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[var(--accent)]">
                        <FileCode2 className="w-4 h-4 shrink-0" />
                        <span>Memoria VHDL y programa.txt</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Genera la entidad combinacional{' '}
                        <code className="font-mono text-[#d7d9dd]">instruction_memory</code> lista para{' '}
                        <strong className="text-[#e5e7eb]">Active-HDL</strong> y el archivo plano en
                        hexadecimal, con botones rápidos para copiar o descargar.
                      </p>
                    </div>

                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#d9f07c]">
                        <HelpCircle className="w-4 h-4 shrink-0" />
                        <span>Pestaña ISA</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Catálogo completo de todas las instrucciones soportadas por la arquitectura
                        elegida (29 en RISC-V, 27 en MIPS32 y 36 en ARM32), clasificadas por tipo y con
                        su descripción en español.
                      </p>
                    </div>
                  </div>
                )}

                {/* STEP 4: Simulador y Diagramas Interactivos */}
                {activeStep === 4 && (
                  <div className="space-y-3">
                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1.5">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[var(--accent)]">
                        <Cpu className="w-4 h-4 shrink-0" />
                        <span>Ejecución en RAM, Registros y Banderas</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Desde la pestaña <strong className="text-[#e5e7eb]">Simulador</strong> de la
                        navbar puedes editar los valores iniciales en RAM de tus variables de entrada,
                        ejecutar el programa hasta <code className="font-mono text-[#d7d9dd]">100,000</code>{' '}
                        ciclos hasta la etiqueta <code className="font-mono text-[var(--accent)]">fin:</code>,
                        revisar valores decimales/hexadecimales finales, desplegar todos los registros e
                        inspeccionar las banderas <code className="font-mono text-[#c084fc]">CPSR (N, Z, C, V)</code>{' '}
                        en ARM32.
                      </p>
                    </div>

                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[var(--accent-border)] space-y-2">
                      <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[var(--accent)]">
                        <Activity className="w-4 h-4 shrink-0" />
                        <span>Diagrama Interactivo del Procesador (RISC-V, MIPS32 y ARM32)</span>
                      </div>
                      <p className="text-[12px] text-[#878c99] leading-relaxed">
                        Debajo de los resultados encontrarás el esquema eléctrico interactivo del
                        procesador activo con buses animados y sincronización exacta por ciclo:
                      </p>
                      <ul className="space-y-1 text-[12px] text-[#d7d9dd] list-disc pl-5">
                        <li>
                          Usa <strong className="text-[#e5e7eb]">Play/Pausa, Paso Anterior/Siguiente, Reiniciar</strong>,
                          selector de velocidad (<code className="font-mono text-[var(--accent)]">0.5x–4x</code>)
                          y barra deslizable de ciclos.
                        </li>
                        <li>
                          Observa los cables iluminados y la tira de <strong className="text-[#e5e7eb]">señales de control</strong>{' '}
                          activas en cada instrucción.
                        </li>
                        <li>
                          <strong className="text-[#e5e7eb]">Haz clic en cualquier bloque</strong> para
                          abrir el inspector de puertos con sus entradas y salidas reales (por ejemplo{' '}
                          <code className="font-mono text-[#d7d9dd]">U1..U18</code> en RISC-V,{' '}
                          <code className="font-mono text-[#d7d9dd]">RegDst / Shift&lt;&lt;2 / ZeroExt</code>{' '}
                          en MIPS32, o <code className="font-mono text-[#d7d9dd]">PC+8 / Barrel Shifter / CPSR</code>{' '}
                          en ARM32).
                        </li>
                      </ul>
                    </div>
                  </div>
                )}

                {/* STEP 5: Info, Ayuda Rápida y Navegación */}
                {activeStep === 5 && (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[#fa3abf]">
                          <BookOpen className="w-3.5 h-3.5 shrink-0" />
                          <span>Sección Info</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Documentación técnica por arquitectura, convención de registros y detalles del
                          mapeo hardware.
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[var(--accent)]">
                          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Botón Flotante ?</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Disponible en la esquina inferior derecha para abrir la guía rápida o relanzar
                          este tutorial cuando lo necesites.
                        </p>
                      </div>

                      <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-1">
                        <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-[#e5e7eb]">
                          <Github className="w-3.5 h-3.5 shrink-0" />
                          <span>Repositorio GitHub</span>
                        </div>
                        <p className="text-[12px] text-[#878c99] leading-relaxed">
                          Acceso directo al código fuente del compilador multi-arquitectura desde la barra
                          superior.
                        </p>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-2.5">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-[#878c99]">
                        Accesos directos para comenzar ahora
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => onGoToPage('compiler')}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-mono text-[12px] font-semibold hover:opacity-90 transition-opacity"
                        >
                          <Code2 className="w-3.5 h-3.5" />
                          <span>Ir al Compilador</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onGoToPage('simulator')}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] text-[#e5e7eb] hover:border-[var(--accent)] font-mono text-[12px] transition-colors"
                        >
                          <Cpu className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Ir al Simulador</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onGoToPage('docs')}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] text-[#e5e7eb] hover:border-[#fa3abf] font-mono text-[12px] transition-colors"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-[#fa3abf]" />
                          <span>Ver Info Técnica</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#121317] border-t border-[#272a2e] shrink-0">
              <label className="inline-flex items-center gap-2 text-[12px] font-mono text-[#878c99] hover:text-[#d7d9dd] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => handleToggleDontShow(e.target.checked)}
                  className="w-3.5 h-3.5 rounded-[2px] accent-[var(--accent)] cursor-pointer"
                />
                <span>No volver a mostrar al abrir</span>
              </label>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1.5 rounded-[4px] text-[12px] font-mono text-[#878c99] hover:text-[#e5e7eb] hover:bg-[#1c1e21] transition-colors"
                >
                  Saltar
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStep((prev) => Math.max(0, prev - 1))}
                  disabled={isFirst}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[12px] font-mono text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Anterior</span>
                </button>
                {isLast ? (
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-mono text-[12px] font-semibold hover:opacity-90 transition-opacity"
                  >
                    <span>Empezar a usar Articompiler</span>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveStep((prev) => Math.min(TUTORIAL_SECTIONS.length - 1, prev + 1))
                    }
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-mono text-[12px] font-semibold hover:opacity-90 transition-opacity"
                  >
                    <span>Siguiente</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
