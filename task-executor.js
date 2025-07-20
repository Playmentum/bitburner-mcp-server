/** @param {NS} ns */
export async function main(ns) {
    ns.disableLog("ALL");
    ns.tail();
    ns.resizeTail(800, 600);
    
    const QUEUE_FILE = "task_queue.txt";
    const RESULTS_FILE = "task_results.txt";
    const POLL_INTERVAL = 2000; // 2 seconds
    
    function log(message) {
        const timestamp = new Date().toLocaleTimeString();
        ns.print(`[${timestamp}] 🤖 ${message}`);
    }
    
    log("Task Executor starting...");
    log(`📋 Queue file: ${QUEUE_FILE}`);
    log(`📤 Results file: ${RESULTS_FILE}`);
    log(`⏱️ Poll interval: ${POLL_INTERVAL}ms`);
    
    // Initialize results file
    if (!ns.fileExists(RESULTS_FILE)) {
        await ns.write(RESULTS_FILE, "[]", "w");
        log("📝 Created empty results file");
    }
    
    let processedTaskIds = new Set();
    
    while (true) {
        try {
            // Check for tasks in queue
            if (ns.fileExists(QUEUE_FILE)) {
                const queueContent = ns.read(QUEUE_FILE);
                if (queueContent.trim()) {
                    let tasks;
                    try {
                        tasks = JSON.parse(queueContent);
                    } catch (parseError) {
                        log(`❌ Error parsing queue: ${parseError.message}`);
                        await ns.sleep(POLL_INTERVAL);
                        continue;
                    }
                    
                    // Process pending tasks
                    const pendingTasks = tasks.filter(task => 
                        task.status === 'pending' && !processedTaskIds.has(task.id)
                    );
                    
                    if (pendingTasks.length > 0) {
                        log(`🔄 Found ${pendingTasks.length} pending tasks`);
                        
                        for (const task of pendingTasks) {
                            await processTask(ns, task, log);
                            processedTaskIds.add(task.id);
                        }
                    }
                }
            } else {
                // Create empty queue file
                await ns.write(QUEUE_FILE, "[]", "w");
                log("📝 Created empty queue file");
            }
        } catch (error) {
            log(`💥 Error in main loop: ${error.message}`);
        }
        
        await ns.sleep(POLL_INTERVAL);
    }
}

async function processTask(ns, task, log) {
    log(`🎯 Processing task ${task.id}: ${task.filename}`);
    
    const startTime = Date.now();
    let result = {
        id: task.id,
        filename: task.filename,
        args: task.args,
        timestamp: task.timestamp,
        processedAt: new Date().toISOString(),
        status: 'completed',
        success: false,
        output: [],
        error: null,
        duration: 0
    };
    
    try {
        // Check if script file exists
        if (!ns.fileExists(task.filename)) {
            throw new Error(`Script file '${task.filename}' not found`);
        }
        
        log(`📂 Script exists, calculating RAM...`);
        const ramCost = ns.getScriptRam(task.filename);
        log(`💾 RAM cost: ${ramCost}GB`);
        
        // Check if we have enough RAM
        const availableRam = ns.getServerMaxRam("home") - ns.getServerUsedRam("home");
        if (ramCost > availableRam) {
            throw new Error(`Not enough RAM. Need ${ramCost}GB, have ${availableRam}GB`);
        }
        
        // Kill any existing instance
        if (ns.isRunning(task.filename, "home", ...task.args)) {
            log(`🛑 Killing existing instance...`);
            ns.kill(task.filename, "home", ...task.args);
            await ns.sleep(500);
        }
        
        // Run the script
        log(`🚀 Executing: ${task.filename} with args: ${JSON.stringify(task.args)}`);
        const pid = ns.exec(task.filename, "home", 1, ...task.args);
        
        if (pid === 0) {
            throw new Error("Failed to start script (exec returned 0)");
        }
        
        log(`✅ Script started with PID: ${pid}`);
        
        // Wait for script to complete (with timeout)
        const maxWaitTime = 30000; // 30 seconds
        let waited = 0;
        let scriptCompleted = false;
        
        while (waited < maxWaitTime && !scriptCompleted) {
            await ns.sleep(1000);
            waited += 1000;
            
            // Check if script is still running
            if (!ns.isRunning(task.filename, "home", ...task.args)) {
                scriptCompleted = true;
                log(`✅ Script completed after ${waited}ms`);
            }
        }
        
        if (!scriptCompleted) {
            log(`⏰ Script timeout after ${maxWaitTime}ms, killing...`);
            ns.kill(task.filename, "home", ...task.args);
            throw new Error(`Script timeout after ${maxWaitTime}ms`);
        }
        
        // Try to get script logs (this might not work reliably)
        try {
            const logs = ns.getScriptLogs(task.filename, "home", ...task.args);
            if (logs && logs.length > 0) {
                result.output = logs;
                log(`📋 Captured ${logs.length} log lines`);
            } else {
                result.output = ["Script executed successfully (no logs captured)"];
            }
        } catch (logError) {
            result.output = [`Script executed successfully (logs unavailable: ${logError.message})`];
        }
        
        result.success = true;
        
    } catch (error) {
        result.success = false;
        result.error = error.message;
        result.output = [`Error: ${error.message}`];
        log(`❌ Task failed: ${error.message}`);
    }
    
    result.duration = Date.now() - startTime;
    
    // Write result to results file
    await writeResult(ns, result, log);
}

async function writeResult(ns, result, log) {
    try {
        // Read existing results
        let results = [];
        if (ns.fileExists("task_results.txt")) {
            const content = ns.read("task_results.txt");
            if (content.trim()) {
                try {
                    results = JSON.parse(content);
                } catch (parseError) {
                    log(`⚠️ Could not parse existing results, starting fresh: ${parseError.message}`);
                    results = [];
                }
            }
        }
        
        // Add new result
        results.push(result);
        
        // Keep only last 50 results
        if (results.length > 50) {
            results = results.slice(-50);
        }
        
        // Write back to file
        await ns.write("task_results.txt", JSON.stringify(results, null, 2), "w");
        log(`📤 Result written for task ${result.id}`);
        
    } catch (error) {
        log(`💥 Error writing result: ${error.message}`);
    }
}