#!/usr/bin/env node

import WebSocket, { WebSocketServer } from 'ws';
import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface BitburnerConnection {
  ws: WebSocket | null;
  connected: boolean;
  messageId: number;
  pendingRequests: Map<number, { resolve: Function; reject: Function }>;
}

interface DashboardEvent {
  id: string;
  timestamp: string;
  type: 'task_queued' | 'task_completed' | 'script_uploaded' | 'file_read';
  data: any;
}

class SimpleBitburnerAPI {
  private bitburner: BitburnerConnection;
  private app: express.Application;
  private httpPort: number = 3001;
  private wsPort: number = 12525;
  private dashboardPort: number = 3002;
  private dashboardWss?: WebSocketServer;
  private recentEvents: DashboardEvent[] = [];

  constructor() {
    this.bitburner = {
      ws: null,
      connected: false,
      messageId: 0,
      pendingRequests: new Map(),
    };

    this.app = express();
    this.setupExpress();
    this.startWebSocketServer();
    this.startDashboardWebSocket();
  }

  private setupExpress() {
    this.app.use(cors());
    this.app.use(express.json({ limit: '10mb' }));

    // Serve dashboard static files
    this.app.use('/dashboard', express.static('public'));

    // Dashboard HTML page
    this.app.get('/dashboard', (req: Request, res: Response) => {
      res.sendFile(path.join(__dirname, '..', 'public', 'dashboard.html'));
    });

    // Dashboard API - get recent events
    this.app.get('/api/dashboard/events', (req: Request, res: Response) => {
      res.json({ success: true, result: this.recentEvents });
    });

    // Health check
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({
        success: true,
        result: {
          status: 'running',
          bitburnerConnected: this.bitburner.connected,
          timestamp: new Date().toISOString(),
        }
      });
    });

    // Upload script to Bitburner
    this.app.post('/api/upload-script', async (req: Request, res: Response) => {
      try {
        const { filename, content } = req.body;
        
        if (!filename || !content) {
          return res.status(400).json({ 
            success: false, 
            error: 'filename and content are required' 
          });
        }

        console.log(`📝 Uploading script: ${filename}`);
        const result = await this.callBitburnerAPI('pushFile', {
          filename,
          content,
          server: 'home'
        });

        // Log dashboard event
        this.logDashboardEvent('script_uploaded', {
          filename,
          contentLength: content.length,
          result
        });

        res.json({ success: true, result });
      } catch (error) {
        console.error(`❌ Upload failed:`, error);
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    // Add task to execution queue
    this.app.post('/api/queue-task', async (req: Request, res: Response) => {
      try {
        const { filename, args = [] } = req.body;
        
        if (!filename) {
          return res.status(400).json({ 
            success: false, 
            error: 'filename is required' 
          });
        }

        console.log(`📋 Queuing task: ${filename} with args:`, args);
        
        // Create task
        const taskId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        const task = {
          id: taskId,
          filename,
          args,
          timestamp: new Date().toISOString(),
          status: 'pending'
        };

        // Read existing queue
        let queue = [];
        try {
          const queueContent = await this.callBitburnerAPI('getFile', {
            filename: 'task_queue.txt',
            server: 'home'
          });
          if (queueContent.trim()) {
            queue = JSON.parse(queueContent);
          }
        } catch (error) {
          // Queue file doesn't exist, start fresh
        }

        // Add new task
        queue.push(task);

        // Write queue back
        await this.callBitburnerAPI('pushFile', {
          filename: 'task_queue.txt',
          content: JSON.stringify(queue, null, 2),
          server: 'home'
        });

        // Log dashboard event
        this.logDashboardEvent('task_queued', {
          taskId,
          filename,
          args,
          queueLength: queue.length
        });

        res.json({ success: true, result: { taskId, filename, args } });
      } catch (error) {
        console.error(`❌ Queue task failed:`, error);
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    // Get task results
    this.app.get('/api/task-results/:taskId', async (req: Request, res: Response) => {
      try {
        const { taskId } = req.params;
        
        console.log(`📋 Getting results for task: ${taskId}`);
        
        const resultsContent = await this.callBitburnerAPI('getFile', {
          filename: 'task_results.txt',
          server: 'home'
        });

        if (!resultsContent.trim()) {
          return res.json({ success: true, result: { taskId, status: 'pending', message: 'No results yet' } });
        }

        const results = JSON.parse(resultsContent);
        const taskResult = results.find((r: any) => r.id === taskId);

        if (!taskResult) {
          return res.json({ success: true, result: { taskId, status: 'pending', message: 'Task not yet processed' } });
        }

        // Log dashboard event if task is completed
        if (taskResult.status === 'completed') {
          this.logDashboardEvent('task_completed', {
            taskId,
            filename: taskResult.filename,
            success: taskResult.success,
            duration: taskResult.duration,
            output: taskResult.output
          });
        }

        res.json({ success: true, result: taskResult });
      } catch (error) {
        console.error(`❌ Get task results failed:`, error);
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    // Read file from Bitburner
    this.app.get('/api/file/:filename', async (req: Request, res: Response) => {
      try {
        const { filename } = req.params;
        
        console.log(`📖 Reading file: ${filename}`);
        const content = await this.callBitburnerAPI('getFile', {
          filename,
          server: 'home'
        });

        res.json({ success: true, result: { filename, content } });
      } catch (error) {
        console.error(`❌ Read file failed:`, error);
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  private async startWebSocketServer(): Promise<void> {
    const wss = new WebSocketServer({ port: this.wsPort });

    console.log(`🎮 Bitburner WebSocket server listening on port ${this.wsPort}`);

    wss.on('connection', (ws) => {
      console.log(`✅ Bitburner connected`);
      this.bitburner.ws = ws;
      this.bitburner.connected = true;

      ws.on('message', (data) => {
        try {
          const response = JSON.parse(data.toString());
          
          if (response.id && this.bitburner.pendingRequests.has(response.id)) {
            const { resolve, reject } = this.bitburner.pendingRequests.get(response.id)!;
            this.bitburner.pendingRequests.delete(response.id);
            
            if (response.error) {
              reject(new Error(response.error.message || 'Bitburner API error'));
            } else {
              resolve(response.result);
            }
          }
        } catch (error) {
          console.error('❌ WebSocket message error:', error);
        }
      });

      ws.on('close', () => {
        console.log(`🔌 Bitburner disconnected`);
        this.bitburner.connected = false;
      });
    });
  }

  private async callBitburnerAPI(method: string, params: any = {}): Promise<any> {
    if (!this.bitburner.connected || !this.bitburner.ws) {
      throw new Error('Bitburner is not connected');
    }

    return new Promise((resolve, reject) => {
      const id = ++this.bitburner.messageId;
      const message = { jsonrpc: "2.0", method, params, id };

      this.bitburner.pendingRequests.set(id, { resolve, reject });

      setTimeout(() => {
        if (this.bitburner.pendingRequests.has(id)) {
          this.bitburner.pendingRequests.delete(id);
          reject(new Error('Request timeout'));
        }
      }, 10000);

      this.bitburner.ws!.send(JSON.stringify(message));
    });
  }

  private logDashboardEvent(type: DashboardEvent['type'], data: any) {
    const event: DashboardEvent = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      type,
      data
    };

    this.recentEvents.unshift(event);
    if (this.recentEvents.length > 100) {
      this.recentEvents.pop();
    }

    // Broadcast to dashboard clients
    this.broadcastToDashboard(event);
  }

  private broadcastToDashboard(event: DashboardEvent) {
    if (this.dashboardWss) {
      this.dashboardWss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'event', data: event }));
        }
      });
    }
  }

  private startDashboardWebSocket() {
    this.dashboardWss = new WebSocketServer({ port: this.dashboardPort });

    console.log(`📊 Dashboard WebSocket server listening on port ${this.dashboardPort}`);

    this.dashboardWss.on('connection', (ws) => {
      console.log('📊 Dashboard client connected');

      // Send initial data
      ws.send(JSON.stringify({
        type: 'initial',
        data: {
          events: this.recentEvents,
          connected: this.bitburner.connected
        }
      }));

      ws.on('close', () => {
        console.log('📊 Dashboard client disconnected');
      });
    });
  }


  public start() {
    this.app.listen(this.httpPort, () => {
      console.log(`🚀 Simple Bitburner API Server running on http://localhost:${this.httpPort}`);
      console.log(`📡 Health check: http://localhost:${this.httpPort}/health`);
      console.log(`🔧 Endpoints:`);
      console.log(`   POST /api/upload-script        - Upload script to Bitburner`);
      console.log(`   POST /api/queue-task           - Add task to execution queue`);
      console.log(`   GET  /api/task-results/<id>    - Get task execution results`);
      console.log(`   GET  /api/file/<filename>      - Read file from Bitburner`);
      console.log(``);
      console.log(`📊 Dashboard: http://localhost:${this.httpPort}/dashboard`);
      console.log(`🔌 Dashboard WebSocket: ws://localhost:${this.dashboardPort}`);
      console.log(`🎮 Connect Bitburner to: ws://localhost:${this.wsPort}`);
    });
  }
}

const server = new SimpleBitburnerAPI();
server.start();