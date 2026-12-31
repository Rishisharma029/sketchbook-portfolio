import React, { useRef, useState } from 'react';
import { Upload } from 'lucide-react';

interface UploadDropzoneProps {
  onFiles: (files: FileList) => void;
  multiple?: boolean;
  accept?: string;
  label?: string;
  hint?: string;
  compact?: boolean;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  onFiles,
  multiple = true,
  accept = 'image/*',
  label = 'Click or drop drawings here',
  hint = 'PNG, JPG, or WebP · Single pages or double-page spreads',
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFiles(e.dataTransfer.files);
    }
  };

  return (
    <div
      className={`dropzone ${dragging ? 'dropzone--active' : ''} ${compact ? 'dropzone--compact' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <Upload size={compact ? 15 : 18} strokeWidth={1.5} className="dropzone__icon" />
      <div className="dropzone__label">{label}</div>
      {hint && !compact && <div className="dropzone__hint">{hint}</div>}
    </div>
  );
};
