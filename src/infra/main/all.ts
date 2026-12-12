// One process instead of three: about 80 MB instead of about 260 MB. There is NO isolation
// between the roles here (the process holds the LLM key and the GitHub token together), so
// this is for running without Docker. With Docker, keep the three separate services.
import "./all-defaults"
import "./logs-mcp"
import "./worker"
import "./bot"
