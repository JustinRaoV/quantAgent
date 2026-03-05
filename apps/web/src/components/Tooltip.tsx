"use client";

/**
 * Tooltip — 纯 CSS hover tooltip 组件
 *
 * 用于给量化术语（滑点、夏普率等）提供解释，
 * 帮助散户用户理解专业参数含义。
 */

interface TooltipProps {
    /** tooltip 展示的解释文字 */
    text: string;
    children?: React.ReactNode;
}

export function Tooltip({ text, children }: TooltipProps) {
    return (
        <span className="qa-tooltip-wrapper">
            {children ?? (
                <span className="qa-tooltip-icon">?</span>
            )}
            <span className="qa-tooltip-content">{text}</span>

            <style>{`
        .qa-tooltip-wrapper {
          position: relative;
          display: inline-flex;
          align-items: center;
          cursor: help;
        }
        .qa-tooltip-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: rgba(255,255,255,0.08);
          color: var(--text-muted);
          font-size: 10px;
          font-weight: 700;
          margin-left: 4px;
          flex-shrink: 0;
        }
        .qa-tooltip-content {
          visibility: hidden;
          opacity: 0;
          position: absolute;
          bottom: calc(100% + 8px);
          left: 50%;
          transform: translateX(-50%);
          background: rgba(15, 23, 42, 0.95);
          border: 1px solid rgba(255,255,255,0.12);
          color: var(--text-secondary);
          padding: 8px 12px;
          border-radius: 8px;
          font-size: 12px;
          line-height: 1.5;
          white-space: normal;
          width: max-content;
          max-width: 240px;
          z-index: 100;
          pointer-events: none;
          transition: opacity 0.15s, visibility 0.15s;
          box-shadow: 0 4px 16px rgba(0,0,0,0.3);
        }
        .qa-tooltip-wrapper:hover .qa-tooltip-content {
          visibility: visible;
          opacity: 1;
        }
      `}</style>
        </span>
    );
}
