// All-in-one mode (no Docker): the three roles share one process and talk over loopback.
// This module must be imported first, before anything reads the environment.
process.env.BIND_HOST ||= "127.0.0.1"
process.env.WORKER_URL ||= `http://127.0.0.1:${process.env.WORKER_PORT || 8080}`
process.env.LOGS_MCP_URL ||= `http://127.0.0.1:${process.env.LOGS_MCP_PORT || 8081}/mcp`
