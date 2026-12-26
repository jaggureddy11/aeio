import React, { useEffect, useState } from 'react';
import {
  globalAnnotationStore,
  AnnotationStoreState,
  OverlayAnnotation,
} from '../../lib/safety/annotations';

interface Props {
  /** Override state for standalone tests/previews. */
  state?: AnnotationStoreState;
}

const DEFAULT_COLOR = '#f05623';
const GUIDE_COLOR = '#38bdf8';

const renderAnnotation = (ann: OverlayAnnotation) => {
  const color = ann.color || (ann.kind === 'guide_step' || ann.kind === 'arrow' ? GUIDE_COLOR : DEFAULT_COLOR);

  switch (ann.kind) {
    case 'highlight': {
      const w = ann.width ?? 120;
      const h = ann.height ?? 44;
      return (
        <g key={ann.id} data-testid={`annotation-highlight-${ann.id}`}>
          <rect
            x={ann.x}
            y={ann.y}
            width={w}
            height={h}
            rx={10}
            ry={10}
            fill={`${color}18`}
            stroke={color}
            strokeWidth={2.5}
          />
          {ann.label && (
            <foreignObject x={ann.x} y={Math.max(8, ann.y - 30)} width={Math.max(160, w)} height={26}>
              <div
                style={{
                  display: 'inline-block',
                  background: '#0f1115e6',
                  color: '#ffffff',
                  border: `1px solid ${color}`,
                  borderRadius: '6px',
                  padding: '2px 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
                }}
              >
                {ann.label}
              </div>
            </foreignObject>
          )}
        </g>
      );
    }

    case 'circle': {
      const r = Math.max(18, (ann.width ?? 48) / 2);
      return (
        <g key={ann.id} data-testid={`annotation-circle-${ann.id}`}>
          <circle
            cx={ann.x}
            cy={ann.y}
            r={r + 6}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
            opacity={0.45}
            strokeDasharray="4 4"
          />
          <circle
            cx={ann.x}
            cy={ann.y}
            r={r}
            fill={`${color}14`}
            stroke={color}
            strokeWidth={2.5}
          />
          {ann.label && (
            <foreignObject x={ann.x + r + 10} y={ann.y - 13} width={220} height={28}>
              <div
                style={{
                  display: 'inline-block',
                  background: '#0f1115eb',
                  color: '#ffffff',
                  border: `1px solid ${color}`,
                  borderRadius: '6px',
                  padding: '3px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
                }}
              >
                {ann.label}
              </div>
            </foreignObject>
          )}
        </g>
      );
    }

    case 'arrow': {
      const tx = ann.to_x ?? ann.x + 80;
      const ty = ann.to_y ?? ann.y + 40;
      const angle = Math.atan2(ty - ann.y, tx - ann.x);
      const headLen = 12;
      const x1 = tx - headLen * Math.cos(angle - Math.PI / 6);
      const y1 = ty - headLen * Math.sin(angle - Math.PI / 6);
      const x2 = tx - headLen * Math.cos(angle + Math.PI / 6);
      const y2 = ty - headLen * Math.sin(angle + Math.PI / 6);
      return (
        <g key={ann.id} data-testid={`annotation-arrow-${ann.id}`}>
          <line
            x1={ann.x}
            y1={ann.y}
            x2={tx}
            y2={ty}
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <polygon points={`${tx},${ty} ${x1},${y1} ${x2},${y2}`} fill={color} />
          {ann.label && (
            <foreignObject x={(ann.x + tx) / 2 - 60} y={(ann.y + ty) / 2 - 28} width={180} height={26}>
              <div
                style={{
                  display: 'inline-block',
                  background: '#0f1115eb',
                  color: '#ffffff',
                  border: `1px solid ${color}`,
                  borderRadius: '6px',
                  padding: '2px 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {ann.label}
              </div>
            </foreignObject>
          )}
        </g>
      );
    }

    case 'ripple': {
      return (
        <g key={ann.id} data-testid={`annotation-ripple-${ann.id}`}>
          <circle
            cx={ann.x}
            cy={ann.y}
            r={22}
            fill={`${color}22`}
            stroke={color}
            strokeWidth={2}
          />
          <circle cx={ann.x} cy={ann.y} r={7} fill={color} opacity={0.9} />
        </g>
      );
    }

    case 'guide_step': {
      return (
        <g key={ann.id} data-testid={`annotation-guide-step-${ann.id}`}>
          <circle cx={ann.x} cy={ann.y} r={16} fill={color} stroke="#ffffff" strokeWidth={2} />
          <text
            x={ann.x}
            y={ann.y + 4}
            textAnchor="middle"
            fill="#090a0c"
            fontSize={12}
            fontWeight={800}
            fontFamily="system-ui, sans-serif"
          >
            {ann.step_number ?? 1}
          </text>
          {ann.label && (
            <foreignObject x={ann.x + 22} y={ann.y - 16} width={280} height={42}>
              <div
                style={{
                  display: 'inline-block',
                  background: '#090a0cf0',
                  color: '#f8fafc',
                  border: `1px solid ${color}`,
                  borderRadius: '8px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                  lineHeight: 1.3,
                  boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
                }}
              >
                {ann.label}
              </div>
            </foreignObject>
          )}
        </g>
      );
    }

    case 'callout':
    default: {
      if (!ann.label) return null;
      return (
        <foreignObject
          key={ann.id}
          x={ann.x}
          y={ann.y}
          width={280}
          height={64}
          data-testid={`annotation-callout-${ann.id}`}
        >
          <div
            style={{
              display: 'inline-block',
              background: '#0f1115f0',
              color: '#f8fafc',
              border: `1px solid ${color}`,
              borderLeftWidth: '4px',
              borderRadius: '8px',
              padding: '6px 11px',
              fontSize: '12px',
              fontWeight: 500,
              boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
            }}
          >
            {ann.label}
          </div>
        </foreignObject>
      );
    }
  }
};

export const AnnotationOverlay: React.FC<Props> = ({ state: stateOverride }) => {
  const [storeState, setStoreState] = useState<AnnotationStoreState>(() =>
    globalAnnotationStore.getState()
  );

  useEffect(() => {
    if (stateOverride) return;
    const unsub = globalAnnotationStore.subscribe(setStoreState);
    return () => {
      unsub();
    };
  }, [stateOverride]);

  const active = stateOverride ?? storeState;
  const hasAnnotations = active.annotations.length > 0;
  const cursor = active.virtualCursor;
  const hasCursor = Boolean(cursor && cursor.visible);

  if (!hasAnnotations && !hasCursor) {
    return null;
  }

  return (
    <div
      data-testid="skydive-annotation-overlay"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 99997,
        overflow: 'hidden',
      }}
    >
      <svg
        width="100%"
        height="100%"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
        }}
      >
        {active.annotations.map(renderAnnotation)}
      </svg>

      {hasCursor && cursor && (
        <div
          data-testid="skydive-virtual-cursor"
          style={{
            position: 'fixed',
            left: `${cursor.x}px`,
            top: `${cursor.y}px`,
            transform: 'translate(-2px, -2px)',
            pointerEvents: 'none',
            transition: 'left 90ms linear, top 90ms linear',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '6px',
            zIndex: 99998,
          }}
        >
          <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
            <path
              d="M2 2L17 11L9.5 12.5L6.5 20L2 2Z"
              fill={cursor.state === 'pointing' ? GUIDE_COLOR : DEFAULT_COLOR}
              stroke="#ffffff"
              strokeWidth="1.75"
              strokeLinejoin="round"
            />
          </svg>
          {cursor.label && (
            <span
              style={{
                background: '#090a0ce8',
                color: '#ffffff',
                border: `1px solid ${cursor.state === 'pointing' ? GUIDE_COLOR : DEFAULT_COLOR}`,
                borderRadius: '999px',
                padding: '2px 8px',
                fontSize: '10px',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
              }}
            >
              {cursor.label}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export default AnnotationOverlay;
