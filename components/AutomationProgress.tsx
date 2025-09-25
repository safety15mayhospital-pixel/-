import React from 'react';

interface AutomationProgressProps {
  log: string[];
  progress: number;
  isError: boolean;
}

const AutomationProgress: React.FC<AutomationProgressProps> = ({ log, progress, isError }) => {
  const progressColor = isError ? 'bg-red-500' : 'bg-sky-500';
  const borderColor = isError ? 'border-red-700/50' : 'border-sky-700/50';
  const textColor = isError ? 'text-red-300' : 'text-sky-300';

  return (
    <div className={`bg-gray-800 rounded-lg p-6 shadow-2xl border ${borderColor} mb-6 animate-fade-in`}>
      <h3 className={`text-xl font-bold ${textColor} mb-4 text-center`}>
        {isError ? 'حدث خطأ في التشغيل' : 'جاري التشغيل التلقائي...'}
      </h3>
      
      {/* Progress Bar */}
      <div className="w-full bg-gray-700 rounded-full h-4 mb-4 overflow-hidden">
        <div 
          className={`h-4 rounded-full ${progressColor} transition-all duration-500 ease-out`} 
          style={{ width: `${progress}%` }}
        ></div>
      </div>

      {/* Log */}
      <div className="font-mono text-sm space-y-2 text-gray-300 bg-gray-900/50 p-4 rounded-md h-40 overflow-y-auto">
        {log.map((entry, index) => (
          <p key={index} className="animate-slide-in">{entry}</p>
        ))}
      </div>
    </div>
  );
};

export default AutomationProgress;
