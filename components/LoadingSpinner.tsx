import React from 'react';

interface LoadingSpinnerProps {
  message?: string;
}

const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({ message }) => {
  return (
    <div className="flex flex-col justify-center items-center p-8 text-center">
      <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-sky-500 mb-4"></div>
      <p className="text-sky-300 text-lg">{message || 'جاري المعالجة...'}</p>
      <p className="text-gray-400">قد يستغرق هذا بضع لحظات.</p>
    </div>
  );
};

export default LoadingSpinner;