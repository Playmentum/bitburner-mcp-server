#!/usr/bin/env node

import fetch from "node-fetch";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

class SimpleBitburnerMCP {
  private server: Server;
  private apiBaseUrl: string;

  constructor() {
    this.apiBaseUrl = 'http://localhost:3001';
    
    this.server = new Server(
      {
        name: "simple-bitburner-mcp",
        version: "2.0.0",
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupHandlers();
  }

  private async apiCall(endpoint: string, method: string = 'GET', body?: any): Promise<any> {
    const url = `${this.apiBaseUrl}${endpoint}`;
    
    try {
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      const data = await response.json() as any;
      
      if (!data.success) {
        throw new Error(data.error || 'API call failed');
      }
      
      return data.result;
    } catch (error) {
      if (error instanceof Error && error.message.includes('ECONNREFUSED')) {
        throw new Error('Bitburner API Server is not running. Start it with: npm run start:simple-api');
      }
      throw error;
    }
  }

  private setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: "health_check",
            description: "Check if the Bitburner API server is running and connected",
            inputSchema: {
              type: "object",
              properties: {},
            },
          },
          {
            name: "upload_and_run_script",
            description: "Upload a NetScript file to Bitburner and execute it",
            inputSchema: {
              type: "object",
              properties: {
                filename: {
                  type: "string",
                  description: "Name for the script file (should end with .js)",
                },
                content: {
                  type: "string",
                  description: "NetScript code content. Must include '/** @param {NS} ns */' and 'export async function main(ns) { ... }'",
                },
                args: {
                  type: "array",
                  description: "Optional arguments to pass to the script",
                  items: { type: "string" },
                },
              },
              required: ["filename", "content"],
            },
          },
          {
            name: "get_task_result",
            description: "Get the result of a previously queued task by task ID",
            inputSchema: {
              type: "object",
              properties: {
                taskId: {
                  type: "string",
                  description: "Task ID returned from upload_and_run_script",
                },
              },
              required: ["taskId"],
            },
          },
          {
            name: "read_file",
            description: "Read a file from Bitburner's filesystem",
            inputSchema: {
              type: "object",
              properties: {
                filename: {
                  type: "string",
                  description: "Name of the file to read",
                },
              },
              required: ["filename"],
            },
          },
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        let result: any;

        switch (name) {
          case "health_check":
            try {
              result = await this.apiCall('/health');
              return {
                content: [{
                  type: "text",
                  text: `✅ API Server Status: ${result.status}
🎮 Bitburner Connected: ${result.bitburnerConnected ? 'Yes' : 'No'}
⏰ Timestamp: ${result.timestamp}`,
                }],
              };
            } catch (error) {
              return {
                content: [{
                  type: "text",
                  text: `❌ API Server not reachable: ${error instanceof Error ? error.message : String(error)}`,
                }],
              };
            }

          case "upload_and_run_script":
            if (!args?.filename || !args?.content) {
              throw new Error('filename and content are required');
            }

            // Upload the script
            await this.apiCall('/api/upload-script', 'POST', {
              filename: args.filename,
              content: args.content
            });

            // Queue the task
            const queueResult = await this.apiCall('/api/queue-task', 'POST', {
              filename: args.filename,
              args: args.args || []
            });

            const taskId = queueResult.taskId;

            // Poll for results (max 30 seconds)
            const maxWaitTime = 30000;
            const pollInterval = 2000;
            let waited = 0;

            while (waited < maxWaitTime) {
              await new Promise(resolve => setTimeout(resolve, pollInterval));
              waited += pollInterval;

              try {
                const taskResult = await this.apiCall(`/api/task-results/${taskId}`);
                
                if (taskResult.status === 'completed') {
                  return {
                    content: [{
                      type: "text",
                      text: `${taskResult.success ? '✅' : '❌'} Script execution ${taskResult.success ? 'completed' : 'failed'}!

📁 Filename: ${taskResult.filename}
🆔 Task ID: ${taskResult.id}
📋 Arguments: ${JSON.stringify(taskResult.args)}
⏱️ Duration: ${taskResult.duration}ms

📝 Output:
${Array.isArray(taskResult.output) ? taskResult.output.join('\\n') : taskResult.output || 'No output'}

${taskResult.error ? `❌ Error: ${taskResult.error}` : ''}`,
                    }],
                  };
                }
              } catch (pollError) {
                // Continue polling
              }
            }

            // Timeout
            return {
              content: [{
                type: "text",
                text: `⏰ Task queued but timed out waiting for results.

📁 Filename: ${args.filename}
🆔 Task ID: ${taskId}

💡 Use get_task_result with task ID to check later.`,
              }],
            };

          case "get_task_result":
            if (!args?.taskId) {
              throw new Error('taskId is required');
            }

            result = await this.apiCall(`/api/task-results/${args.taskId}`);
            
            return {
              content: [{
                type: "text",
                text: `📋 Task Result: ${result.id}

Status: ${result.status}
Success: ${result.success ? '✅' : '❌'}
${result.processedAt ? `Processed: ${result.processedAt}` : ''}
${result.duration ? `Duration: ${result.duration}ms` : ''}

📝 Output:
${Array.isArray(result.output) ? result.output.join('\\n') : result.output || 'No output'}

${result.error ? `❌ Error: ${result.error}` : ''}`,
              }],
            };

          case "read_file":
            if (!args?.filename) {
              throw new Error('filename is required');
            }

            result = await this.apiCall(`/api/file/${args.filename}`);
            
            return {
              content: [{
                type: "text",
                text: `📖 File: ${result.filename}

${result.content || 'File is empty'}`,
              }],
            };

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `❌ Error: ${error instanceof Error ? error.message : String(error)}`,
          }],
        };
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("Simple Bitburner MCP running!");
  }
}

const client = new SimpleBitburnerMCP();
client.run().catch(console.error);