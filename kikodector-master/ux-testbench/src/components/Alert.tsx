import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * Promise-based stand-in for RN's Alert.alert — native dialog parity for the
 * bench (used by delete-all confirmations and export errors).
 */

export interface AlertButton {
  text: string;
  style?: 'cancel' | 'destructive' | 'default' | 'primary';
  onPress?: () => void;
}

interface AlertState {
  title: string;
  message?: string;
  buttons: AlertButton[];
}

const AlertContext = createContext<(title: string, message?: string, buttons?: AlertButton[]) => void>(() => {});

export function AlertProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AlertState | null>(null);

  const showAlert = useCallback((title: string, message?: string, buttons?: AlertButton[]) => {
    setState({ title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] });
  }, []);

  const resolve = (button: AlertButton) => {
    setState(null);
    button.onPress?.();
  };

  const value = useMemo(() => showAlert, [showAlert]);

  return (
    <AlertContext.Provider value={value}>
      {children}
      {state && (
        <div className="alert-overlay">
          <div className="alert-card" role="alertdialog" aria-label={state.title}>
            <div className="alert-title">{state.title}</div>
            {state.message && <div className="alert-message">{state.message}</div>}
            <div className="alert-buttons">
              {state.buttons.map((button) => (
                <button
                  key={button.text}
                  type="button"
                  className={`alert-button ${
                    button.style === 'destructive' ? 'destructive' : button.style === 'primary' ? 'primary' : ''
                  }`}
                  onClick={() => resolve(button)}
                >
                  {button.text}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </AlertContext.Provider>
  );
}

export function useAlert() {
  return useContext(AlertContext);
}
