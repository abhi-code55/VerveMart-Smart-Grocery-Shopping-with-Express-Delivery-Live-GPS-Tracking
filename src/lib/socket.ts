import { io, Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function getSocket(authToken?: string): Socket {
  if (!socketInstance) {
    socketInstance = io({
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
      auth: authToken ? { token: authToken } : undefined,
    });
  } else if (authToken) {
    socketInstance.auth = { token: authToken };
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
  }
  return socketInstance;
}

export function updateSocketAuth(authToken?: string) {
  if (!socketInstance) return;
  socketInstance.auth = authToken ? { token: authToken } : {};
  if (socketInstance.connected) {
    socketInstance.disconnect().connect();
  }
}
