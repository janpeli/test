import { store } from "@/app/store";
import {
  addErrorListMessage,
  addOutputListMessage,
  clearErrorList,
  setActiveList,
  togglePanel,
  type StatusPanelTab,
} from "./status-panel.slice";

export const setActivePanel = (list: StatusPanelTab) => {
  store.dispatch(setActiveList(list));
};

export const toggleStatusPanel = () => {
  store.dispatch(togglePanel());
};

export const addErrorMessage = (
  message: string,
  type: "info" | "warning" | "error" = "warning"
) => {
  store.dispatch(addErrorListMessage({ type, message }));
};

export const addOutputMessage = (message: string) => {
  store.dispatch(addOutputListMessage(message));
};

export const clearErrors = () => {
  store.dispatch(clearErrorList());
};
