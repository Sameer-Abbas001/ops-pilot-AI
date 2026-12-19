from __future__ import annotations

import asyncio
import json
from pathlib import Path

from langchain.agents import create_agent
from langchain_core.runnables import RunnableConfig

from app.core import BaseAgent, format_prompt
from app.agents.shared_evidence import summarize_reads
from settings import settings
from mcp_servers.mcp_client_manager import MCPClientManager

from .models import TerraformScoutInput, TerraformScoutOutput

_MCP_CONFIG_PATH = Path(__file__).parent.parent.parent.parent / "mcp_servers" / "servers.json"


class TerraformScoutAgent(BaseAgent):
    def __init__(self, **kwargs) -> None:
        super().__init__("terraform_scouter", **kwargs)
        self._mcp_manager = MCPClientManager()
        self._init_lock = asyncio.Lock()
        self._agent = None
        self._tool_names: list[str] = []
        self._initialized = False

    async def _initialize(self) -> None:
        async with self._init_lock:
            if self._initialized:
                return

            with open(_MCP_CONFIG_PATH) as f:
                config: dict = json.load(f)

            terraform_conf = {"terraform": config.get("terraform", {})}
            if not terraform_conf["terraform"]:
                raise ValueError("'terraform' not configured in servers.json")

            read_tools = {
                "list_workspaces", "get_workspace_details", "list_runs", "get_run_details",
                "get_plan_details", "list_registry_modules", "search_modules", "get_module_details",
            }
            tools = [
                tool for tool in await self._mcp_manager.get_tools(terraform_conf)
                if tool.name in read_tools
            ]
            if not tools:
                raise RuntimeError("Terraform MCP returned no tools")

            self._tool_names = [tool.name for tool in tools]
            if settings.shared_ollama:
                self._tools = tools
                self._initialized = True
                return
            self._agent = create_agent(
                model=self.llm, tools=tools, system_prompt=self._prompts["system"]
            )
            self._initialized = True

    async def run(self, inp: TerraformScoutInput) -> TerraformScoutOutput:
        await self._initialize()

        if settings.shared_ollama:
            workspace = settings.TERRAFORM_WORKSPACE or inp.workspace
            scope = {"workspace": workspace}
            summary, used = await summarize_reads(self.llm, self._tools, [
                ("get_workspace_details", scope), ("list_runs", scope),
            ])
            return TerraformScoutOutput(
                task=inp.task, workspace=workspace, summary=summary, tools_used=used,
            )

        user_message = format_prompt(
            self._prompts["user_template"],
            task=inp.task,
            workspace=inp.workspace or "default",
            extra_context=inp.extra_context or "No incident context provided.",
        )

        config = RunnableConfig(
            configurable={"thread_id": f"terraform_scout_{inp.workspace}_{inp.task}"},
            recursion_limit=20,
        )

        try:
            response = await asyncio.wait_for(
                self._agent.ainvoke(
                    {
                        "messages": [
                            ("user", user_message),
                        ]
                    },
                    config=config,
                ),
                timeout=60,
            )
        except asyncio.TimeoutError:
            return TerraformScoutOutput(
                task=inp.task,
                workspace=inp.workspace,
                summary="TerraformScoutAgent timed out. Check Terraform MCP configuration.",
                tools_used=self._tool_names,
            )

        messages = response.get("messages", [])
        summary = (
            messages[-1].content if messages and hasattr(messages[-1], "content") else str(response)
        )

        return TerraformScoutOutput(
            task=inp.task,
            workspace=inp.workspace,
            summary=summary,
            tools_used=self._tool_names,
        )

    async def cleanup(self) -> None:
        await self._mcp_manager.cleanup()
