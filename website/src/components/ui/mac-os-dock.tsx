'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { cn } from '@/lib/utils';

export interface DockApp {
  id: string;
  name: string;
  icon: string;
}

export interface MacOSDockProps {
  apps: DockApp[];
  onAppClick: (appId: string) => void;
  openApps?: string[];
  activeAppId?: string;
  className?: string;
}

const MacOSDock: React.FC<MacOSDockProps> = ({
  apps,
  onAppClick,
  openApps = [],
  activeAppId,
  className = '',
}) => {
  const [mouseX, setMouseX] = useState<number | null>(null);
  const [currentScales, setCurrentScales] = useState<number[]>(() => apps.map(() => 1));
  const [currentPositions, setCurrentPositions] = useState<number[]>([]);
  const dockRef = useRef<HTMLDivElement>(null);
  const iconRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const animationFrameRef = useRef<number | undefined>(undefined);
  const lastMouseMoveTime = useRef<number>(0);

  const getResponsiveConfig = useCallback(() => {
    if (typeof window === 'undefined') {
      return { baseIconSize: 56, maxScale: 1.55, effectWidth: 260 };
    }

    const smallerDimension = Math.min(window.innerWidth, window.innerHeight);

    if (window.innerWidth < 520) {
      const mobileSpacing = 4;
      const mobilePadding = 8;
      const usable = window.innerWidth - 40 - mobilePadding * 2 - (apps.length - 1) * mobileSpacing;
      return {
        baseIconSize: Math.max(24, Math.floor(usable / apps.length)),
        maxScale: 1.22,
        effectWidth: 140,
      };
    } else if (smallerDimension < 768) {
      return {
        baseIconSize: 44,
        maxScale: 1.4,
        effectWidth: 210,
      };
    } else {
      return {
        baseIconSize: 54,
        maxScale: 1.55,
        effectWidth: 260,
      };
    }
  }, [apps.length]);

  const [config, setConfig] = useState(getResponsiveConfig);
  const { baseIconSize, maxScale, effectWidth } = config;
  const minScale = 1.0;
  const baseSpacing = baseIconSize < 38 ? 4 : Math.max(6, Math.round(baseIconSize * 0.14));

  useEffect(() => {
    const handleResize = () => setConfig(getResponsiveConfig());
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [getResponsiveConfig]);

  // Authentic macOS cosine-based magnification algorithm
  const calculateTargetMagnification = useCallback(
    (mousePosition: number | null) => {
      if (mousePosition === null) {
        return apps.map(() => minScale);
      }

      return apps.map((_, index) => {
        const normalIconCenter = index * (baseIconSize + baseSpacing) + baseIconSize / 2;
        const minX = mousePosition - effectWidth / 2;
        const maxX = mousePosition + effectWidth / 2;

        if (normalIconCenter < minX || normalIconCenter > maxX) {
          return minScale;
        }

        const theta = ((normalIconCenter - minX) / effectWidth) * 2 * Math.PI;
        const cappedTheta = Math.min(Math.max(theta, 0), 2 * Math.PI);
        const scaleFactor = (1 - Math.cos(cappedTheta)) / 2;

        return minScale + scaleFactor * (maxScale - minScale);
      });
    },
    [apps, baseIconSize, baseSpacing, effectWidth, maxScale],
  );

  const calculatePositions = useCallback(
    (scales: number[]) => {
      let currentX = 0;
      return scales.map((scale) => {
        const scaledWidth = baseIconSize * scale;
        const centerX = currentX + scaledWidth / 2;
        currentX += scaledWidth + baseSpacing;
        return centerX;
      });
    },
    [baseIconSize, baseSpacing],
  );

  useEffect(() => {
    const initialScales = apps.map(() => minScale);
    setCurrentScales(initialScales);
    setCurrentPositions(calculatePositions(initialScales));
  }, [apps, calculatePositions]);

  const animateToTarget = useCallback(() => {
    const targetScales = calculateTargetMagnification(mouseX);
    const targetPositions = calculatePositions(targetScales);
    const lerpFactor = mouseX !== null ? 0.22 : 0.14;

    setCurrentScales((prevScales) =>
      prevScales.map((scale, index) => scale + (targetScales[index] - scale) * lerpFactor),
    );

    setCurrentPositions((prevPositions) =>
      prevPositions.map((pos, index) => pos + ((targetPositions[index] ?? pos) - pos) * lerpFactor),
    );

    const scalesNeedUpdate = currentScales.some(
      (scale, index) => Math.abs(scale - targetScales[index]) > 0.002,
    );
    const positionsNeedUpdate = currentPositions.some(
      (pos, index) => Math.abs(pos - (targetPositions[index] ?? pos)) > 0.1,
    );

    if (scalesNeedUpdate || positionsNeedUpdate || mouseX !== null) {
      animationFrameRef.current = requestAnimationFrame(animateToTarget);
    }
  }, [mouseX, calculateTargetMagnification, calculatePositions, currentScales, currentPositions]);

  useEffect(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    animationFrameRef.current = requestAnimationFrame(animateToTarget);
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [animateToTarget]);

  const updatePointerX = useCallback(
    (clientX: number) => {
      const now = performance.now();
      if (now - lastMouseMoveTime.current < 16) return;
      lastMouseMoveTime.current = now;

      if (dockRef.current) {
        const rect = dockRef.current.getBoundingClientRect();
        const padding = baseIconSize < 38 ? 8 : Math.max(10, Math.round(baseIconSize * 0.2));
        setMouseX(clientX - rect.left - padding);
      }
    },
    [baseIconSize],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => updatePointerX(e.clientX),
    [updatePointerX],
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches[0]) updatePointerX(e.touches[0].clientX);
    },
    [updatePointerX],
  );

  const handleMouseLeave = useCallback(() => {
    setMouseX(null);
  }, []);

  const triggerBounce = (element: HTMLElement) => {
    const bounceHeight = Math.max(-10, -baseIconSize * 0.18);
    element.style.transition = 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)';
    element.style.transform = `translateY(${bounceHeight}px)`;
    window.setTimeout(() => {
      element.style.transform = 'translateY(0px)';
    }, 180);
  };

  const handleAppClick = (appId: string, index: number) => {
    const el = iconRefs.current[index];
    if (el) triggerBounce(el);
    onAppClick(appId);
  };

  const contentWidth =
    currentPositions.length > 0
      ? Math.max(...currentPositions.map((pos, index) => pos + (baseIconSize * currentScales[index]) / 2))
      : apps.length * (baseIconSize + baseSpacing) - baseSpacing;

  const padding = baseIconSize < 38 ? 8 : Math.max(10, Math.round(baseIconSize * 0.2));

  return (
    <div
      ref={dockRef}
      role="toolbar"
      aria-label="macOS apps supported by Aeio"
      className={cn(
        'macos-dock-glass relative select-none transition-[border-color] duration-200',
        className,
      )}
      style={{
        width: `${Math.ceil(contentWidth + padding * 2)}px`,
        maxWidth: '100%',
        borderRadius: `${Math.max(16, Math.round(baseIconSize * 0.36))}px`,
        padding: `${padding}px`,
      }}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleMouseLeave}
      onTouchCancel={handleMouseLeave}
    >
      <div
        className="relative w-full"
        style={{ height: `${baseIconSize}px` }}
      >
        {apps.map((app, index) => {
          const scale = currentScales[index] ?? 1;
          const position = currentPositions[index] ?? index * (baseIconSize + baseSpacing) + baseIconSize / 2;
          const scaledSize = baseIconSize * scale;
          const isActive = activeAppId === app.id;
          const isOpen = openApps.includes(app.id);

          return (
            <button
              key={app.id}
              type="button"
              ref={(el) => {
                iconRefs.current[index] = el;
              }}
              title={app.name}
              aria-label={`Preview Aeio in ${app.name}`}
              aria-pressed={isActive}
              onClick={() => handleAppClick(app.id, index)}
              className="group absolute bottom-0 flex cursor-pointer flex-col items-center justify-end rounded-xl border-0 bg-transparent p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E934E]/40"
              style={{
                left: `${position - scaledSize / 2}px`,
                width: `${scaledSize}px`,
                height: `${scaledSize}px`,
                transformOrigin: 'bottom center',
                zIndex: Math.round(scale * 10),
              }}
            >
              {/* Minimal dark frosted tooltip on hover */}
              <span
                className="pointer-events-none absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-[6px] border border-white/15 bg-[#1C1C1F]/90 px-2.5 py-0.5 text-[11px] font-medium text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 sm:block"
                style={{ boxShadow: '0 6px 16px rgba(0,0,0,0.32)' }}
              >
                {app.name}
              </span>

              <img
                src={app.icon}
                alt={app.name}
                width={scaledSize}
                height={scaledSize}
                draggable={false}
                className="h-full w-full object-contain"
                style={{
                  filter: `drop-shadow(0 ${scale > 1.2 ? 4 : 2}px ${scale > 1.2 ? 8 : 4}px rgba(0,0,0,${0.12 + (scale - 1) * 0.1}))`,
                }}
              />

              {isOpen && (
                <span
                  aria-hidden="true"
                  className="absolute left-1/2 -translate-x-1/2 rounded-full transition-colors"
                  style={{
                    bottom: `${Math.max(-6, -Math.round(baseIconSize * 0.12))}px`,
                    width: '4px',
                    height: '4px',
                    backgroundColor: isActive ? '#34D399' : '#FFFFFF',
                    opacity: isActive ? 1 : 0.72,
                  }}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default MacOSDock;
