export const stopListening = (port: MessagePort): void => {
  port.onmessage = null;
};
