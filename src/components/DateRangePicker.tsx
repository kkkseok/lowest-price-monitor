'use client';

import { useId } from 'react';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
}

export default function DateRangePicker({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}: DateRangePickerProps) {
  const id = useId();
  const startId = `${id}-start`;
  const endId = `${id}-end`;
  const errorId = `${id}-error`;
  // 'YYYY-MM-DD'는 문자열 비교로 순서가 맞다
  const reversed = !!startDate && !!endDate && startDate > endDate;

  return (
    <div>
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <label htmlFor={startId} className="text-sm font-medium text-gray-700">
            시작일
          </label>
          <input
            id={startId}
            name="start_date"
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(e) => onStartDateChange(e.target.value)}
            aria-invalid={reversed}
            aria-describedby={reversed ? errorId : undefined}
            className="px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
          />
        </div>
        <span className="text-gray-500 font-medium" aria-hidden="true">
          ~
        </span>
        <div className="flex items-center gap-2">
          <label htmlFor={endId} className="text-sm font-medium text-gray-700">
            종료일
          </label>
          <input
            id={endId}
            name="end_date"
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => onEndDateChange(e.target.value)}
            aria-invalid={reversed}
            aria-describedby={reversed ? errorId : undefined}
            className="px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
          />
        </div>
      </div>
      {reversed && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-red-600">
          시작일이 종료일보다 늦어요. 시작일을 앞당기거나 종료일을 늦춰 주세요.
        </p>
      )}
    </div>
  );
}
