

import React from 'react';
import { ICONS } from '../constants';

// This component is currently not used in the main App.tsx but is kept for potential future use or modularity.
// It represents a single step in a guided process.
interface SolutionStepProps {
  step: {
    icon: string;
    title: string;
    description: string;
  };
  index: number;
}

const SolutionStep: React.FC<SolutionStepProps> = ({ step, index }) => {
  const iconElement = ICONS[step.icon.toUpperCase()] || ICONS.DEFAULT;

  return (
    <div className="bg-gray-800/50 backdrop-blur-sm rounded-xl shadow-lg p-6 flex items-start space-x-4 space-x-reverse transition-all duration-300 hover:bg-gray-700/60 hover:shadow-sky-500/10">
      <div className="flex-shrink-0">
        <div className="relative">
          <span className="absolute -top-2 -right-2 flex items-center justify-center w-8 h-8 bg-sky-600 text-white font-bold rounded-full text-sm ring-4 ring-gray-800">
            {index + 1}
          </span>
          <div className="p-3 bg-gray-700 rounded-full text-sky-400">
            {iconElement}
          </div>
        </div>
      </div>
      <div className="flex-1 text-right">
        <h3 className="text-lg font-semibold text-sky-300 mb-1">{step.title}</h3>
        <p className="text-gray-300 leading-relaxed">{step.description}</p>
      </div>
    </div>
  );
};

export default SolutionStep;