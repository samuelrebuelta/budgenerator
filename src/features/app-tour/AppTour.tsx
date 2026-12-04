import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { Button, IconButton } from '@/shared/ui';
import { readStarterDataset } from '@/features/company-setup/dataset';
import { AppTourContext } from './context';
import {
  consumeAfterSetupTourPending,
  isAfterSetupTourPending,
  isWelcomeTourPending,
  markWelcomeTourComplete,
} from './model';

const fullTourSteps = [
  {
    path: '/budgets',
    target: '[data-tour="budget-create"]',
    title: 'El presupuesto es el centro',
    description:
      'Aquí organizas cada obra: crea un presupuesto desde cero, reutiliza una plantilla o continúa desde una solicitud recibida.',
  },
  {
    path: '/profile/solicitudes',
    target: '[data-page-header]',
    title: 'Una solicitud puede ser tu próximo presupuesto',
    description:
      'Comparte el formulario público y recibe aquí lo que necesita cada cliente. Desde una solicitud puedes crear un presupuesto conservando su contexto.',
  },
  {
    path: '/catalog',
    target: '[data-tour="category-import"]',
    title: 'Construye con tu catálogo',
    description:
      'Los capítulos agrupan las partidas de cada obra. Importa una categoría como base y adapta sus unidades, costes y precios a tu empresa.',
  },
  {
    path: '/templates',
    target: '[data-tour="template-create"]',
    title: 'Lo que repites, guárdalo',
    description:
      'Crea plantillas con los capítulos y partidas habituales y úsalas como base de nuevos presupuestos.',
  },
  {
    path: '/profile',
    target: '[data-tour="company-profile"]',
    title: 'Tu empresa aparece en cada presupuesto',
    description:
      'Añade el nombre, los datos y el logo que quieres mostrar en los presupuestos que compartes.',
  },
  {
    path: '/projects',
    target: '[data-page-header]',
    title: 'Del presupuesto al proyecto',
    description:
      'Cuando el cliente acepta el presupuesto, conviértelo en proyecto para seguir partidas, registrar imprevistos y consultar la evolución por fecha.',
  },
] as const;

const afterSetupSteps = fullTourSteps.filter(
  ({ target }) => target !== '[data-tour="category-import"]',
);
type TourVariant = 'full' | 'after-setup';

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function RenovatorMascot() {
  return (
    <svg className="app-tour-mascot" viewBox="0 0 64 72" aria-hidden="true">
      <circle cx="32" cy="36" r="32" fill="#dcece4" />
      <path d="M23 50h8l-2 13h-7l1-13Zm10 0h8l4 13h-7l-5-13Z" fill="#183e3b" />
      <path d="M21 39h23l4 14H18l3-14Z" fill="#c65d3b" />
      <path d="m28 40 5 6 5-6" fill="none" stroke="#fffdf8" strokeWidth="2" />
      <path d="M25 23c0-7 4-11 9-11s9 4 9 11v8c0 6-4 10-9 10s-9-4-9-10v-8Z" fill="#efc8a5" />
      <path d="M22 23c0-9 5-15 12-15s12 6 12 15v2H22v-2Z" fill="#d4a33b" />
      <path d="M20 23h28c0 3-2 5-5 5H25c-3 0-5-2-5-5Z" fill="#b78026" />
      <circle cx="30" cy="29" r="1.2" fill="#183e3b" />
      <circle cx="38" cy="29" r="1.2" fill="#183e3b" />
      <path
        d="M31 34c1 1 3 1 4 0"
        fill="none"
        stroke="#9a513b"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
      <path d="m20 42-6 9 5 3 7-9m18-3 6 8-4 4-8-8" fill="#c65d3b" />
      <path d="m14 49-3 3 6 4 3-3" fill="#efc8a5" />
      <path d="m46 49 4 4-3 4-5-4" fill="#efc8a5" />
      <rect
        x="43"
        y="49"
        width="10"
        height="13"
        rx="1.5"
        fill="#fffdf8"
        stroke="#24564c"
        strokeWidth="1.5"
      />
      <path d="M46 53h4m-4 3h4" stroke="#24564c" strokeLinecap="round" strokeWidth="1" />
    </svg>
  );
}

export function AppTourProvider({ userId, children }: { userId?: string; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [tour, setTour] = useState<{ uid: string | undefined; variant: TourVariant } | null>(null);
  const open = tour !== null && tour.uid === userId;
  const steps = open && tour.variant === 'after-setup' ? afterSetupSteps : fullTourSteps;
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const legacyStartedFor = useRef<string | null>(null);
  const previousStepPath = useRef<string | null>(null);
  const stepIndex = steps.findIndex((step) => step.path === location.pathname);
  const currentStep = stepIndex >= 0 ? steps[stepIndex] : null;

  // Closing a manual tour on Presupuestos is not a new visit to that page.
  const onRouteEntered = useEffectEvent((pathname: string, userId: string | undefined) => {
    if (!userId || open) return;
    if (readStarterDataset() && isAfterSetupTourPending(userId)) {
      if (pathname === '/budgets' && consumeAfterSetupTourPending(userId)) {
        previousStepPath.current = null;
        setTour({ uid: userId, variant: 'after-setup' });
      }
      return;
    }
    if (legacyStartedFor.current === userId || !isWelcomeTourPending(userId)) return;
    legacyStartedFor.current = userId;
    previousStepPath.current = null;
    setTour({ uid: userId, variant: 'full' });
    if (pathname !== '/budgets') navigate('/budgets', { replace: true });
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => onRouteEntered(location.pathname, userId));
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, userId]);

  const closeTour = useCallback(() => {
    if (userId) markWelcomeTourComplete(userId);
    previousStepPath.current = null;
    setTour(null);
    setSpotlight(null);
  }, [userId]);

  useEffect(() => {
    if (!currentStep) {
      if (open && previousStepPath.current && previousStepPath.current !== location.pathname)
        closeTour();
      return;
    }
    previousStepPath.current = currentStep.path;
  }, [closeTour, currentStep, location.pathname, open]);

  const startTour = useCallback(() => {
    previousStepPath.current = null;
    setSpotlight(null);
    setTour({ uid: userId, variant: 'full' });
    if (location.pathname !== '/budgets') navigate('/budgets');
  }, [location.pathname, navigate, userId]);

  const goToStep = (index: number) => {
    const nextStep = steps[index];
    if (!nextStep) return;
    previousStepPath.current = nextStep.path;
    navigate(nextStep.path);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeTour();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeTour, open]);

  useLayoutEffect(() => {
    if (!open || !currentStep) return;
    let frame = 0;
    let updateFrame = 0;
    const updateSpotlight = () => {
      const target = document.querySelector<HTMLElement>(currentStep.target);
      if (!target) {
        setSpotlight(null);
        return;
      }
      const rect = target.getBoundingClientRect();
      const next = {
        top: Math.max(4, rect.top - 5),
        left: Math.max(4, rect.left - 5),
        width: Math.min(rect.width + 10, window.innerWidth - Math.max(4, rect.left - 5) - 4),
        height: Math.min(rect.height + 10, window.innerHeight - Math.max(4, rect.top - 5) - 4),
      };
      setSpotlight((previous) =>
        previous &&
        previous.top === next.top &&
        previous.left === next.left &&
        previous.width === next.width &&
        previous.height === next.height
          ? previous
          : next,
      );
    };
    frame = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(currentStep.target);
      if (target) {
        const rect = target.getBoundingClientRect();
        if (rect.top < 72 || rect.bottom > window.innerHeight - 96) {
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          target.scrollIntoView({
            block: 'nearest',
            behavior: reducedMotion ? 'instant' : 'smooth',
          });
        }
      }
      updateFrame = requestAnimationFrame(updateSpotlight);
    });
    const observer = new MutationObserver(updateSpotlight);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', updateSpotlight);
    window.addEventListener('scroll', updateSpotlight, true);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(updateFrame);
      observer.disconnect();
      window.removeEventListener('resize', updateSpotlight);
      window.removeEventListener('scroll', updateSpotlight, true);
    };
  }, [currentStep, location.pathname, open]);

  const nextStep = stepIndex >= 0 ? steps[stepIndex + 1] : undefined;
  const previousStep = stepIndex > 0 ? steps[stepIndex - 1] : undefined;

  return (
    <AppTourContext.Provider value={{ startTour }}>
      {children}
      {open && currentStep && (
        <div className="app-tour-layer no-print">
          {spotlight ? (
            <div
              className="app-tour-spotlight"
              aria-hidden="true"
              style={{
                top: spotlight.top,
                left: spotlight.left,
                width: spotlight.width,
                height: spotlight.height,
              }}
            />
          ) : (
            <div className="app-tour-scrim" aria-hidden="true" />
          )}
          <section
            role="dialog"
            aria-modal="false"
            aria-label="Guía interactiva de Budgenerator"
            data-app-tour
            data-step={stepIndex + 1}
            className="app-tour-card"
          >
            <div className="app-tour-heading">
              <RenovatorMascot />
              <div className="min-w-0 flex-1">
                <p className="app-tour-progress">
                  Paso {stepIndex + 1} de {steps.length}
                </p>
                <h2 className="app-tour-title">{currentStep.title}</h2>
              </div>
              <IconButton
                label="Cerrar guía"
                icon={<X size={18} aria-hidden="true" />}
                size="sm"
                className="text-ink-muted"
                onClick={closeTour}
              />
            </div>
            <p className="app-tour-description" aria-live="polite">
              {currentStep.description}
            </p>
            <div className="app-tour-actions">
              <Button variant="ghost" onClick={closeTour}>
                Omitir guía
              </Button>
              <div className="flex items-center gap-2">
                <IconButton
                  variant="secondary"
                  label="Paso anterior"
                  icon={<ArrowLeft size={16} aria-hidden="true" />}
                  disabled={!previousStep}
                  onClick={() => previousStep && goToStep(stepIndex - 1)}
                />
                <Button
                  onClick={() => {
                    if (nextStep) goToStep(stepIndex + 1);
                    else {
                      closeTour();
                      navigate('/budgets');
                    }
                  }}
                >
                  {nextStep ? 'Siguiente' : 'Volver a presupuestos'}
                  <ArrowRight size={16} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </section>
        </div>
      )}
    </AppTourContext.Provider>
  );
}
