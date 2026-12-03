import { toUserMessage } from '@bg/domain/lib/errors';
import type { CrewColor } from '@bg/domain/types';
import { crewColor } from '../projects/team';

/** Texts repeated across the team screens (parity with web `src/pages/workforce/model/copy.ts`). */
export const TEAM_COPY = {
  backLabel: 'Volver a Equipo',
  scheduleTitle: 'Equipo',
  scheduleDescription: 'Organiza cada semana quién va a cada proyecto.',
  manageTitle: 'Gestionar equipo',
  manageDescription: 'Registra a las personas de obra y agrúpalas en cuadrillas identificables.',
  newJobTitle: 'Nuevo trabajo',
  newJobDescription: 'Programa un remate o ajuste y asigna quién se encargará.',
  saveError: 'No se ha podido guardar. Vuelve a intentarlo.',
  permissionDenied: 'No tienes permiso para modificar el equipo de esta cuenta.',
  retry: 'Reintentar',
  weekJobsUnavailable:
    'Esta semana aún no tiene trabajos cargados en esta sesión. Conéctate a internet para consultarlos.',
  offlineJobsUnavailable:
    'Sin conexión. Los trabajos puntuales de esta semana no están cargados localmente.',
  weekScheduleUnavailable:
    'Esta semana aún no tiene datos cargados en esta sesión. Conéctate a internet para consultarla.',
  jobsLoadFailed: 'No se han podido cargar los trabajos puntuales de esta semana.',
  projectsLoadFailed: 'No se han podido cargar los proyectos de esta semana.',
  scheduleLoadFailed: 'No se ha podido cargar la planificación de proyectos de esta semana.',
  weekLoadFailed:
    'No se han podido cargar la planificación ni los trabajos puntuales de esta semana.',
  emptyDay: 'No hay proyectos ni trabajos puntuales para este día.',
  emptyFilteredDay: 'No hay asignaciones de este equipo para este día.',
  assignmentsLoading: 'Cargando asignaciones…',
  assignmentsUnavailable: 'Asignaciones no disponibles',
  emptyAssignments: 'Sin equipo asignado',
  editDayTeam: 'Cambiar equipo del día',
} as const;

export interface CrewColorOption {
  value: CrewColor;
  label: string;
  fill: string;
  ink: string;
  dot: string;
}

const CREW_COLOR_LABELS: { value: CrewColor; label: string }[] = [
  { value: 'blue', label: 'Azul' },
  { value: 'green', label: 'Verde' },
  { value: 'amber', label: 'Ámbar' },
  { value: 'rose', label: 'Rosa' },
  { value: 'violet', label: 'Violeta' },
  { value: 'cyan', label: 'Turquesa' },
  { value: 'slate', label: 'Pizarra' },
];

export const CREW_COLOR_OPTIONS: CrewColorOption[] = CREW_COLOR_LABELS.map(({ value, label }) => ({
  value,
  label,
  ...crewColor(value),
}));

export function teamErrorMessage(error: unknown, fallback: string = TEAM_COPY.saveError): string {
  return toUserMessage(error, {
    fallback,
    offline: 'No hay conexión con el servicio.',
    permissionDenied: TEAM_COPY.permissionDenied,
  });
}
