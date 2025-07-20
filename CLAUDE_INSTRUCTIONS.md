# Claude Desktop Instructions for Bitburner MCP

This document provides instructions for Claude Desktop to properly interact with the Bitburner MCP (Model Context Protocol) system.

## ⚠️ CRITICAL WARNING ⚠️

**NEVER use these functions in uploaded scripts - they will break the MCP system:**
- `ns.kill()` (unless targeting specific scripts you created)
- `ns.killall()` 
- `ns.exit()`
- `ns.spawn()`

**The task-executor.js script MUST keep running for the MCP to work!**

## Overview

The Bitburner MCP allows Claude Desktop to:
- Upload and execute arbitrary NetScript code in the Bitburner game
- Read files from Bitburner's filesystem  
- Get task execution results and logs
- Check system health and connectivity

## Available Tools

### 1. `health_check`
**Purpose**: Verify the connection to Bitburner and system status
**Parameters**: None
**When to use**: Always call this first to ensure the system is working

**Example**:
```
Tool: health_check
Parameters: {}
```

### 2. `upload_and_run_script` 
**Purpose**: Upload NetScript code to Bitburner and execute it immediately
**Parameters**:
- `filename` (required): Script filename (must end with `.js`)
- `content` (required): NetScript code content
- `args` (optional): Array of string arguments to pass to the script

**CRITICAL NetScript Requirements**:
- MUST include `/** @param {NS} ns */` comment at the top
- MUST have `export async function main(ns) { ... }` structure
- Use `ns.print()` for output that will be captured in logs
- Use `await ns.sleep()` for delays instead of `setTimeout`

**Example**:
```
Tool: upload_and_run_script
Parameters: {
  "filename": "player-info.js",
  "content": "/** @param {NS} ns */\nexport async function main(ns) {\n    const player = ns.getPlayer();\n    ns.print(`Player: ${player.name}`);\n    ns.print(`Money: ${ns.formatNumber(player.money)}`);\n    ns.print(`Hacking: ${player.skills.hacking}`);\n}",
  "args": []
}
```

### 3. `get_task_result`
**Purpose**: Get detailed results from a previously executed task
**Parameters**:
- `taskId` (required): Task ID returned from `upload_and_run_script`

**When to use**: If `upload_and_run_script` times out or you want to check results later

**Example**:
```
Tool: get_task_result
Parameters: {
  "taskId": "1753049648203-8kuquoj1o"
}
```

### 4. `read_file`
**Purpose**: Read any file from Bitburner's filesystem
**Parameters**:
- `filename` (required): Name of file to read

**Example**:
```
Tool: read_file
Parameters: {
  "filename": "myScript.js"
}
```

## Best Practices for Claude Desktop

### 1. Always Start with Health Check
Before attempting any Bitburner operations, call `health_check` to ensure:
- API server is running
- Bitburner is connected
- System is ready

### 2. NetScript Code Guidelines

**ALWAYS include these elements in NetScript:**
```javascript
/** @param {NS} ns */
export async function main(ns) {
    // Your code here
    ns.print("Use ns.print() for output that gets captured");
}
```

**Common NetScript patterns:**
```javascript
// Get player information
const player = ns.getPlayer();
ns.print(`Money: ${ns.formatNumber(player.money)}`);

// Scan network
const servers = [];
const visited = new Set();
const toVisit = ["home"];
while (toVisit.length > 0) {
    const current = toVisit.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    servers.push(current);
    toVisit.push(...ns.scan(current).filter(s => !visited.has(s)));
}
ns.print(`Found ${servers.length} servers`);

// Basic hacking
const target = "n00dles";
if (ns.hasRootAccess(target)) {
    const money = await ns.hack(target);
    ns.print(`Hacked ${target} for ${ns.formatNumber(money)}`);
}
```

### 3. Error Handling
If you get errors:
- Check that NetScript syntax is correct
- Ensure the script file doesn't already exist or isn't already running
- Verify Bitburner has enough RAM to run the script
- Use `get_task_result` to get detailed error information

### 4. File Management
- Script files are uploaded to Bitburner's "home" server
- Files persist between sessions
- Use descriptive filenames (e.g., `scan-network.js`, `hack-targets.js`)

### 5. Execution Flow
1. `health_check` - Verify system is ready
2. `upload_and_run_script` - Execute your NetScript
3. Wait for results (usually 2-30 seconds)
4. If timeout, use `get_task_result` with the returned task ID

## Common Use Cases

### Information Gathering
```javascript
/** @param {NS} ns */
export async function main(ns) {
    const player = ns.getPlayer();
    ns.print(`=== Player Stats ===`);
    ns.print(`Name: ${player.name}`);
    ns.print(`Money: ${ns.formatNumber(player.money)}`);
    ns.print(`Hacking: ${player.skills.hacking}`);
    ns.print(`Location: ${player.location}`);
}
```

### Server Analysis
```javascript
/** @param {NS} ns */
export async function main(ns) {
    const servers = ns.scan("home");
    ns.print(`=== Servers Connected to Home ===`);
    for (const server of servers) {
        const info = ns.getServer(server);
        ns.print(`${server}: Hack Lvl ${info.requiredHackingSkill}, Money ${ns.formatNumber(info.moneyMax)}`);
    }
}
```

### Basic Automation
```javascript
/** @param {NS} ns */
export async function main(ns) {
    const targets = ["n00dles", "foodnstuff", "sigma-cosmetics"];
    
    for (const target of targets) {
        try {
            if (ns.hasRootAccess(target)) {
                const money = await ns.hack(target);
                ns.print(`Hacked ${target}: +${ns.formatNumber(money)}`);
            } else {
                ns.print(`${target}: No root access`);
            }
        } catch (error) {
            ns.print(`${target}: Error - ${error.message}`);
        }
    }
}
```

## Troubleshooting

### "API Server not reachable"
- Ensure the Bitburner API server is running (`npm run start:simple-api`)
- Check that Bitburner is connected to `ws://localhost:12525`

### "Script execution failed"
- Check NetScript syntax (missing `/** @param {NS} ns */` or `export async function main(ns)`)
- Verify sufficient RAM on home server
- Ensure script name doesn't conflict with existing running scripts

### "Task timed out"
- Script may be taking longer than 30 seconds
- Use `get_task_result` with the task ID to check status
- Consider breaking complex operations into smaller scripts

### "No logs captured"
- Script executed but didn't use `ns.print()`
- Script may have completed too quickly
- Add `ns.print()` statements for debugging

## Critical Safety Rules - MUST FOLLOW

### **NEVER use these dangerous functions in uploaded scripts:**
- `ns.kill()` - Can kill the task executor system
- `ns.killall()` - Will terminate all scripts including the executor
- `ns.exit()` - Can terminate the executor
- `ns.spawn()` - Can interfere with task execution
- `ns.run()` with `task-executor.js` as filename
- `ns.exec()` with `task-executor.js` as filename

### **Safe Script Patterns:**
```javascript
/** @param {NS} ns */
export async function main(ns) {
    // ✅ SAFE: Read-only operations
    const player = ns.getPlayer();
    const servers = ns.scan("home");
    
    // ✅ SAFE: Hacking operations
    await ns.hack("n00dles");
    await ns.grow("n00dles");
    await ns.weaken("n00dles");
    
    // ✅ SAFE: File operations on your own scripts
    await ns.write("mydata.txt", "some data");
    const data = ns.read("mydata.txt");
    
    // ✅ SAFE: Server analysis
    const serverInfo = ns.getServer("n00dles");
    
    // ❌ DANGEROUS: Never do this
    // ns.kill("task-executor.js");  // DON'T DO THIS
    // ns.killall("home");           // DON'T DO THIS
}
```

### **If you need to manage other scripts:**
```javascript
// ✅ SAFE: Kill only your own scripts
ns.kill("my-script.js", "home");

// ✅ SAFE: Check what's running first
const processes = ns.ps("home");
const myScripts = processes.filter(p => p.filename.startsWith("my-"));
for (const process of myScripts) {
    ns.kill(process.filename, "home", ...process.args);
}

// ❌ DANGEROUS: Don't kill unknown scripts
// ns.kill(processes[0].filename); // Could kill task-executor.js
```

## Security Notes

- Only upload scripts you trust - they run with full game access
- Scripts have access to all NetScript APIs and can modify game state
- Be cautious with scripts that spend money or make permanent changes
- Files uploaded to Bitburner persist between sessions
- **CRITICAL**: Never use `ns.kill()`, `ns.killall()`, or `ns.exit()` without specific targets
- Always check `ns.ps()` before killing processes to avoid terminating the task executor

---

Remember: Always start with `health_check`, write proper NetScript with `ns.print()` for output, and use descriptive filenames!