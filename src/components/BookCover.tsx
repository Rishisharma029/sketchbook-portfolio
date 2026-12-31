import React from 'react';
import type { Sketchbook } from '../types';

interface BookCoverProps {
  sketchbook: Sketchbook;
  className?: string;
  style?: React.CSSProperties;
  compact?: boolean;
}

/**
 * Renders either an uploaded cover photograph or a realistic tactile clothbound
 * hardcover sketchbook with woven linen grain, spine crease, and stamped serif title.
 */
export const BookCover: React.FC<BookCoverProps> = ({
  sketchbook,
  className = '',
  style,
  compact = false,
}) => {
  if (sketchbook.coverUrl) {
    return (
      <img
        src={sketchbook.coverUrl}
        alt={sketchbook.title}
        className={className}
        style={style}
        draggable={false}
      />
    );
  }

  const bg = sketchbook.coverColor || '#1f1f1e';
  const ink = sketchbook.coverInk || '#f1f0ea';

  return (
    <div
      className={`cloth-cover ${compact ? 'cloth-cover--compact' : ''} ${className}`}
      style={{
        backgroundColor: bg,
        color: ink,
        ...style,
      }}
      aria-label={sketchbook.title}
    >
      <div className="cloth-cover__spine" aria-hidden="true" />
      <div className="cloth-cover__grain" aria-hidden="true" />
      <div className="cloth-cover__frame">
        <div className="cloth-cover__label">{sketchbook.subtitle}</div>
        <div className="cloth-cover__title">{sketchbook.title}</div>
      </div>
    </div>
  );
};
