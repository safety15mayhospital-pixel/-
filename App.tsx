import React, { useState, useCallback, useRef, useEffect } from 'react';
import QRCode from 'qrcode';
import { 
  extractDataFromImage, 
  fetchAdditionalData, 
  answerEmployeeQuestion,
  fetchInitialEmployeeList,
  fetchPendingSubmissions,
  fetchLatestSubmission
} from './services/geminiService';
import LoadingSpinner from './components/LoadingSpinner';
import ErrorMessage from './components/ErrorMessage';
import AutomationProgress from './components/AutomationProgress';
import type { Employee, ChatMessage, PendingSubmission } from './types';


const Header: React.FC = () => (
  <header className="text-center py-6">
    <div className="inline-block bg-gray-800 p-2 rounded-full ring-4 ring-gray-700/50">
       <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456zM16.898 20.572L16.5 21.75l-.398-1.178a3.375 3.375 0 00-2.455-2.456L12.75 18l1.178-.398a3.375 3.375 0 002.455-2.456L16.5 14.25l.398 1.178a3.375 3.375 0 002.456 2.456L20.25 18l-1.178.398a3.375 3.375 0 00-2.456 2.456z" />
        </svg>
    </div>
    <h1 className="text-4xl font-bold text-gray-100 mt-4">لوحة تحكم مساعد الموارد البشرية</h1>
    <p className="text-lg text-gray-400 mt-2">نظام متصل يراقب ويعالج بيانات الموظفين تلقائياً.</p>
  </header>
);

const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<'dashboard' | 'chat'>('dashboard');
  
  // Automation State
  const [isAutomating, setIsAutomating] = useState<boolean>(false);
  const [automationLog, setAutomationLog] = useState<string[]>([]);
  const [automationProgress, setAutomationProgress] = useState<number>(0);
  const [automationError, setAutomationError] = useState<boolean>(false);
  const [submissionToProcess, setSubmissionToProcess] = useState<PendingSubmission | null>(null);

  // Loading & Polling State
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [pollingStatus, setPollingStatus] = useState<string>('جاري التهيئة...');

  // Data State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingSubmission[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Chat State
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [isAiThinking, setIsAiThinking] = useState<boolean>(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Initial data load
  useEffect(() => {
    const initialize = async () => {
      try {
        const [initialEmployees, initialSubmissions] = await Promise.all([
          fetchInitialEmployeeList(),
          fetchPendingSubmissions()
        ]);
        setEmployees(initialEmployees);
        setPendingSubmissions(initialSubmissions);
      } catch (error) {
        console.error("Initialization failed:", error);
        setPollingStatus("فشل تحميل البيانات الأولية.");
      } finally {
        setIsInitializing(false);
      }
    };
    initialize();
  }, []);
  
  // Polling for new submissions
  useEffect(() => {
    if (isInitializing) return;

    const intervalId = setInterval(async () => {
      if (isAutomating) return; // Don't poll while an automation is running
      try {
        setPollingStatus('جاري البحث عن ردود جديدة...');
        const newSubmissions = await fetchLatestSubmission();
        if (newSubmissions.length > 0) {
           setPendingSubmissions(prev => [...newSubmissions, ...prev]);
           setPollingStatus('تم العثور على رد جديد!');
        } else {
           setPollingStatus(`آخر فحص في: ${new Date().toLocaleTimeString('ar-EG')}`);
        }
      } catch (error) {
        console.error("Polling error:", error);
        setPollingStatus('خطأ في الاتصال.');
      }
    }, 15000); // Poll every 15 seconds

    return () => clearInterval(intervalId);
  }, [isInitializing, isAutomating]);


  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory]);

  const handleBackToDashboard = () => {
    setSelectedEmployee(null);
    setChatHistory([]);
    setCurrentView('dashboard');
  };
  
  const handleProcessSubmission = async (submission: PendingSubmission) => {
      if(isAutomating) return;

      setSubmissionToProcess(submission);
      setIsAutomating(true);
      setAutomationLog(['[1/5] تم استلام رد جديد. بدء التشغيل التلقائي...']);
      setAutomationProgress(10);
      setAutomationError(false);

      try {
        await new Promise(res => setTimeout(res, 500));
        setAutomationLog(prev => [...prev, '[2/5] جاري محاكاة قراءة صورة البطاقة من رابط جوجل درايف...']);
        setAutomationProgress(25);
        const extractedData = await extractDataFromImage(submission);

        await new Promise(res => setTimeout(res, 1000));
        setAutomationLog(prev => [...prev, `[3/5] جاري البحث الذكي عن أفضل تطابق لـ "${extractedData.fullName}" في قاعدة البيانات...`]);
        setAutomationProgress(50);
        const additionalData = await fetchAdditionalData(extractedData.fullName, employees);

        const newEmployee: Employee = { 
          ...extractedData, 
          ...additionalData, 
          email: submission.email, 
          phone: submission.phone 
        };

        await new Promise(res => setTimeout(res, 800));
        setAutomationLog(prev => [...prev, '[4/5] جاري إنشاء السيرة الذاتية، رمز QR، وربط مجلد Drive...']);
        setAutomationProgress(75);
        
        try {
          const driveFolderUrl = `https://drive.google.com/drive/folders/fake-folder-for-${newEmployee.employeeId}`;
          const qrContent = `Name: ${newEmployee.fullName}\nID: ${newEmployee.employeeId}\nDrive Folder: ${driveFolderUrl}`;
          await QRCode.toDataURL(qrContent.trim(), { width: 256, margin: 2, color: { dark: '#FFFFFF', light: '#111827' } });
        } catch (qrErr) {
           console.error("QR Generation failed during automation", qrErr);
        }

        await new Promise(res => setTimeout(res, 700));
        setAutomationLog(prev => [...prev, `[5/5] جاري إرسال بريد إلكتروني ترحيبي إلى ${submission.email}...`]);
        setAutomationProgress(90);

        await new Promise(res => setTimeout(res, 1000));
        setEmployees(prev => [newEmployee, ...prev].sort((a,b) => a.fullName.localeCompare(b.fullName)));
        setPendingSubmissions(prev => prev.filter(sub => sub.email !== submission.email));
        setAutomationLog(prev => [...prev, '✅ اكتملت العملية بنجاح! تمت إضافة الموظف إلى قاعدة البيانات.']);
        setAutomationProgress(100);

        setTimeout(() => { 
            setIsAutomating(false); 
            setSubmissionToProcess(null);
        }, 5000);

      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred.";
        setAutomationLog(prev => [...prev, `❌ خطأ في التشغيل: ${errorMessage}`]);
        setAutomationProgress(100);
        setAutomationError(true);
        setTimeout(() => { 
            setIsAutomating(false); 
            setSubmissionToProcess(null);
            setAutomationError(false);
        }, 8000);
      }
  };


  const handleSelectEmployee = (employee: Employee) => {
    setSelectedEmployee(employee);
    setChatHistory([{
      sender: 'ai',
      text: `أهلاً بك مجددًا. أنت الآن تتصفح ملف الموظف ${employee.fullName}. كيف يمكنني مساعدتك؟`
    }]);
    setCurrentView('chat');
  };

  const handleSendMessage = async () => {
    if (!chatInput.trim() || isAiThinking || !selectedEmployee) return;

    const userMessage: ChatMessage = { sender: 'user', text: chatInput };
    setChatHistory(prev => [...prev, userMessage]);
    setChatInput('');
    setIsAiThinking(true);
    
    const aiResponseText = await answerEmployeeQuestion(chatInput, selectedEmployee);

    const aiMessage: ChatMessage = { sender: 'ai', text: aiResponseText };
    setChatHistory(prev => [...prev, aiMessage]);
    setIsAiThinking(false);
  };
  
  const filteredEmployees = employees.filter(emp => 
    emp.fullName.toLowerCase().startsWith(searchTerm.toLowerCase()) ||
    (emp.employeeId && emp.employeeId.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (emp.phone && emp.phone.includes(searchTerm))
  );
  
  const renderDashboard = () => (
    <div className="space-y-8">
      {isAutomating && submissionToProcess && <AutomationProgress log={automationLog} progress={automationProgress} isError={automationError} />}

      {/* Pending Submissions Table */}
      <div className="bg-gray-800 rounded-lg p-6 shadow-2xl border border-gray-700">
          <div className="flex justify-between items-center mb-4">
              <h2 className="text-2xl font-bold text-sky-300">ردود النماذج الجديدة (قيد الانتظار)</h2>
              <div className="flex items-center gap-2 text-sm text-gray-400">
                <div className={`w-3 h-3 rounded-full ${pollingStatus.startsWith('جاري') ? 'animate-pulse bg-yellow-400' : 'bg-green-400'}`}></div>
                <span>{pollingStatus}</span>
              </div>
          </div>
           <div className="overflow-x-auto bg-gray-900/60 border border-gray-700 rounded-lg">
              <table className="w-full text-right">
                <thead className="bg-gray-700/50">
                  <tr>
                    <th className="p-3 font-bold text-gray-300">وقت الاستلام</th>
                    <th className="p-3 font-bold text-gray-300">البريد الإلكتروني</th>
                    <th className="p-3 font-bold text-gray-300">رقم الهاتف</th>
                    <th className="p-3 font-bold text-gray-300"></th>
                  </tr>
                </thead>
                <tbody>
                  {pendingSubmissions.map((sub, index) => (
                    <tr key={index} className={`border-b border-gray-700 ${submissionToProcess?.email === sub.email ? 'bg-sky-900/50' : ''}`}>
                      <td className="p-3 text-gray-400">{sub.submissionTime}</td>
                      <td className="p-3 text-gray-200">{sub.email}</td>
                      <td className="p-3 text-gray-400">{sub.phone}</td>
                      <td className="p-3 text-left">
                         <button 
                           onClick={() => handleProcessSubmission(sub)} 
                           disabled={isAutomating}
                           className="bg-sky-600 hover:bg-sky-700 text-white font-bold py-2 px-4 rounded-lg transition-colors disabled:bg-gray-600 disabled:cursor-not-allowed"
                         >
                           معالجة
                         </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
               {pendingSubmissions.length === 0 && (
                <div className="text-center p-6 text-gray-500">
                  <p>في انتظار وصول ردود جديدة من نموذج جوجل...</p>
                </div>
              )}
           </div>
      </div>
      
      {/* Employee Database Table */}
      <div className="bg-gray-800 rounded-lg p-6 shadow-2xl border border-gray-700">
          <h2 className="text-2xl font-bold text-sky-300 mb-4">قاعدة بيانات الموظفين</h2>
          <div className="relative mb-4">
            <input type="text" placeholder="ابحث في قاعدة البيانات..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full bg-gray-900/50 border border-gray-600 rounded-md p-3 pr-10 text-gray-200 focus:ring-2 focus:ring-sky-500 text-right" />
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"><svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" /></svg></span>
          </div>
          <div className="overflow-x-auto bg-gray-900/60 border border-gray-700 rounded-lg">
            <table className="w-full text-right">
              <thead className="bg-gray-700/50">
                <tr>
                  <th className="p-3 font-bold text-gray-300">الاسم الكامل</th>
                  <th className="p-3 font-bold text-gray-300">المسمى الوظيفي</th>
                  <th className="p-3 font-bold text-gray-300">رقم الموظف</th>
                  <th className="p-3 font-bold text-gray-300"></th>
                </tr>
              </thead>
              <tbody>
                {filteredEmployees.map((employee, index) => (
                  <tr key={index} onClick={() => handleSelectEmployee(employee)} className="border-b border-gray-700 hover:bg-gray-700/80 cursor-pointer transition-colors">
                    <td className="p-3 text-gray-200">{employee.fullName}</td>
                    <td className="p-3 text-gray-400">{employee.jobTitle}</td>
                    <td className="p-3 text-gray-400">{employee.employeeId}</td>
                    <td className="p-3">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {employees.length > 0 && filteredEmployees.length === 0 && (
              <div className="text-center p-6 text-gray-500">
                <p>لم يتم العثور على موظفين يطابقون بحثك.</p>
              </div>
            )}
          </div>
      </div>
    </div>
  );
  
  const renderChatView = () => (
    <div className="bg-gray-800/50 backdrop-blur-sm rounded-xl shadow-lg p-6 border border-gray-700">
      <div className="flex justify-between items-center mb-6 border-b-2 border-gray-700 pb-3">
          <button onClick={handleBackToDashboard} className="text-sm bg-gray-600 hover:bg-gray-700 text-gray-200 py-1 px-3 rounded-lg flex items-center gap-1">
             <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" /></svg>
             <span>العودة للوحة التحكم</span>
          </button>
          <h2 className="text-2xl font-bold text-gray-200">مساعد الدردشة للموظف: {selectedEmployee?.fullName}</h2>
      </div>
      <div className="h-80 overflow-y-auto p-4 bg-gray-900/50 rounded-lg space-y-4 mb-4">
        {chatHistory.map((msg, index) => (
          <div key={index} className={`flex items-start gap-3 ${msg.sender === 'user' ? 'flex-row-reverse' : ''}`}>
            <div className={`p-2 rounded-full text-white ${msg.sender === 'ai' ? 'bg-sky-600' : 'bg-gray-600'}`}>
              {msg.sender === 'ai' ? 
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" /></svg> :
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" /></svg>
              }
            </div>
            <div className={`px-4 py-2 rounded-lg max-w-xs md:max-w-md ${msg.sender === 'user' ? 'bg-gray-700 text-gray-200' : 'bg-sky-900/80 text-sky-100'}`}>
              <p>{msg.text}</p>
            </div>
          </div>
        ))}
        {isAiThinking && (
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-full text-white bg-sky-600">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" /></svg>
            </div>
            <div className="px-4 py-2 rounded-lg bg-sky-900/80 text-sky-100 animate-pulse">
              <p>يفكر...</p>
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
          placeholder="اسأل أي شيء عن الموظف..."
          className="flex-1 bg-gray-900 border border-gray-600 rounded-md p-3 text-gray-200 focus:ring-2 focus:ring-sky-500 text-right"
          disabled={isAiThinking}
        />
        <button onClick={handleSendMessage} disabled={isAiThinking || !chatInput.trim()} className="bg-sky-600 hover:bg-sky-700 text-white font-bold p-3 rounded-lg transition-colors disabled:bg-gray-600 disabled:cursor-not-allowed">
          {isAiThinking ? (
             <div className="animate-spin rounded-full h-5 w-5 border-t-2 border-b-2 border-white"></div>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen text-gray-200 p-4 md:p-8 bg-gray-900 bg-gradient-to-br from-gray-900 to-gray-800/50">
      <div className="max-w-7xl mx-auto">
        <Header />
        <main className="mt-8">
          {isInitializing ? (
            <LoadingSpinner message="جاري تحميل بيانات الموظفين..." />
          ) : (
            currentView === 'dashboard' ? renderDashboard() : renderChatView()
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
