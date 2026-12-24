"""A handoff can show the owner's execution evidence without carrying authority."""

import json
from uuid import uuid4

from app.db.session import SessionLocal
from app.models.agent_run import AgentRun
from app.models.conversation import Conversation
from app.models.project_space import ProjectSpace
from tests.auth_helpers import register_workspace_user, register_workspace_user_in_team

URL = "/api/v1/companion/handoffs"


def test_public_offline_copy_is_the_blank_program(client):
    from app.delivery_bundle import portable_notebook

    response = client.get("/delivery/portable")
    assert response.status_code == 200
    assert response.text == portable_notebook()
    assert response.headers["content-disposition"].startswith("attachment;")
    assert "connect-src 'none'" in response.text
    assert '<script id="studio-preset" type="application/json">null</script>' in response.text
    assert "__CAIBAO_SHELL__" not in response.text
    assert 'src="/web/' not in response.text
    assert client.head("/delivery/portable").content == b""


def test_browser_entry_points_have_portable_module_types(client, monkeypatch):
    import mimetypes

    for ext in (".js", ".mjs"):
        monkeypatch.setitem(mimetypes.types_map, ext, "text/plain")
    for path in ("/web/companion.js", "/web/delivery/main.mjs", "/web/companion-state.mjs"):
        asset = client.get(path)
        assert asset.status_code == 200
        assert asset.headers["content-type"].startswith("text/javascript")
    assert client.get("/web/missing.mjs").status_code == 404


def test_brief_is_owner_scoped_read_only_and_omits_private_runtime_payloads(client):
    assert client.get(URL).status_code == 401
    team, user = register_workspace_user(client, prefix="handoff", display_name="交付人")
    conversation = client.post("/api/v1/conversations", json={"title": "版本验证"}).json()
    run_id = str(uuid4())
    with SessionLocal() as db:
        db.add(AgentRun(
            run_id=run_id, team_id=team, user_id=user, trigger_channel="companion",
            conversation_id=conversation["conversation_id"], space_id=conversation["space_id"],
            task="核对两个文件", final_answer="private-answer", status="requires_confirmation",
            required_confirmations_json='[{"arguments":"private-args"}]',
            request_payload_json='{"meta":"private-context"}',
            execution_identity_json='{"backend":"codex","model":"example","endpoint":"private-url"}',
            context_snapshot_json='{"history":"private-history"}',
            task_plan_json=json.dumps({
                "version": 1, "revision": 1, "source": "codex.todo_list", "model_reported": True,
                "steps": [{"id": "1", "content": "核对原件", "status": "completed"}],
                "limited": False, "explanation": None,
            }),
        ))
        db.commit()
    result = client.get(URL, params={"run_id": run_id})
    assert result.status_code == 200
    assert "no-store" in result.headers["cache-control"]
    marker = result.headers["X-CaiBao-Account"]
    assert len(marker) == 64 and marker == client.get("/api/v1/auth/me").headers["X-CaiBao-Account"]
    assert client.get(URL, headers={"X-CaiBao-Account": marker}).status_code == 200
    assert "private-" not in result.text
    item, = result.json()
    assert set(item) == {"run_id", "task", "status", "created_at", "backend", "model", "task_plan", "execution_receipt"}
    assert item["backend"] == "codex" and item["model"] == "example"
    assert item["execution_receipt"] is None
    assert item["task_plan"]["steps"][0]["content"] == "核对原件"
    with SessionLocal() as db:
        assert db.get(AgentRun, run_id).status == "requires_confirmation"
    register_workspace_user_in_team(client, team_id=team, prefix="other", display_name="同组")
    assert client.get(URL, headers={"X-CaiBao-Account": marker}).status_code == 409
    assert client.post("/api/v1/conversations", headers={"X-CaiBao-Account": marker},
                       json={"title": "旧页签"}).status_code == 409
    assert client.get(URL).json() == []
    assert client.get(URL, params={"run_id": run_id}).json() == []


def test_existing_run_and_archived_or_invalid_records(client):
    team, user = register_workspace_user(client, prefix="brief", display_name="发起人")
    conversation = client.post("/api/v1/conversations", json={"title": "test"}).json()
    run_id = client.post("/api/v1/companion/runs", json={
        "conversation_id": conversation["conversation_id"], "task": "确认版本", "mode": "chat",
    }).json()["run_id"]
    assert client.get(URL, params={"limit": 1}).json()[0]["run_id"] == run_id
    assert client.get(URL, params={"limit": 51}).status_code == 422
    with SessionLocal() as db:
        conv = db.get(Conversation, conversation["conversation_id"])
        conv.status = "archived"
        space = ProjectSpace(space_id=str(uuid4()), team_id=team, owner_user_id=user,
                             name="deleted", status="deleted")
        db.add(space)
        db.flush()
        for channel, space_id in (("agent", None), ("agent", space.space_id), ("qqbot", None)):
            db.add(AgentRun(
                run_id=str(uuid4()), team_id=team, user_id=user, trigger_channel=channel,
                space_id=space_id, task="legacy", status="interrupted",
                task_plan_json="{", execution_identity_json='{"backend":[]}', execution_receipt_json="[",
            ))
        db.commit()
    item, = client.get(URL).json()
    assert item["task"] == "legacy"
    assert item["backend"] is None and item["model"] is None
    assert item["task_plan"] is None and item["execution_receipt"] is None
    assert client.get(URL, params={"run_id": run_id}).json() == []
