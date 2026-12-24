"""Foreign-key ordered cleanup for the existing developer-admin delete actions."""

from __future__ import annotations

from sqlalchemy import and_, delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import DomainValidationError
from app.models.agent_app import AgentApp
from app.models.agent_app_version import AgentAppVersion
from app.models.agent_run import AgentRun
from app.models.agent_run_event import AgentRunEvent
from app.models.agent_run_worker import AgentRunWorker
from app.models.agent_step import AgentStep
from app.models.answer_favorite import AnswerFavorite
from app.models.auth_refresh_session import AuthRefreshSession
from app.models.chat_history import ChatHistory
from app.models.chunk_embedding import ChunkEmbedding
from app.models.conclusion import Conclusion
from app.models.conversation import Conversation
from app.models.document import Document
from app.models.document_chunk import DocumentChunk
from app.models.embedding_model_config import EmbeddingModelConfig
from app.models.incident import Incident
from app.models.llm_model_config import LLMModelConfig
from app.models.memory_card import MemoryCard
from app.models.memory_card_embedding import MemoryCardEmbedding
from app.models.peer_agent_config import PeerAgentConfig
from app.models.proactive_delivery import ProactiveDelivery
from app.models.proactive_event_log import ProactiveEventLog
from app.models.proactive_source import ProactiveSource
from app.models.project_space import ProjectSpace
from app.models.subagent_job import SubAgentJob
from app.models.team import Team
from app.models.user import User


def delete_workspace_rows(db: Session, *, team_id: str, user_id: str | None = None) -> None:
    """Delete a whole team's rows, or only one member's private database rows.

    Use scoped subqueries rather than copying unbounded ID lists to the client.
    Assets with a team-level lifecycle must not disappear with their creator.
    """
    whole_team = user_id is None

    def owner(model):
        same_team = model.team_id == team_id
        return same_team if whole_team else and_(same_team, model.user_id == user_id)

    def remove(model, *conditions):
        db.execute(delete(model).where(*conditions).execution_options(synchronize_session=False))

    def any_row(model, *conditions):
        return db.scalar(select(1).select_from(model).where(*conditions).limit(1)) is not None

    runs = select(AgentRun.run_id).where(owner(AgentRun))
    if (
        any_row(AgentRun, owner(AgentRun), AgentRun.status.in_(("queued", "running", "requires_confirmation")))
        or any_row(AgentRunWorker, AgentRunWorker.run_id.in_(runs), AgentRunWorker.state == "active")
        or any_row(SubAgentJob, owner(SubAgentJob), SubAgentJob.status.in_(("queued", "running")))
    ):
        raise DomainValidationError("请先停止或完成待处理的任务，再删除工作区。")
    if not whole_team:
        for model in (AgentApp, AgentAppVersion, Incident):
            if any_row(model, model.team_id == team_id, model.created_by_user_id == user_id):
                raise DomainValidationError("该账号仍关联团队应用或事件，需先处理这些共享记录。")

    spaces = (ProjectSpace.team_id == team_id,)
    documents = (Document.team_id == team_id,)
    if not whole_team:
        spaces += (ProjectSpace.owner_user_id == user_id,)
        space_ids = select(ProjectSpace.space_id).where(*spaces)
        conversations = select(Conversation.conversation_id).where(owner(Conversation))
        documents += (or_(Document.conversation_id.in_(conversations), Document.space_id.in_(space_ids)),)
    document_ids = select(Document.document_id).where(*documents)
    if any_row(Document, Document.origin_document_id.in_(document_ids), Document.document_id.not_in(document_ids)):
        raise DomainValidationError("其他工作区仍在使用这里的文档，已保留原有数据。")
    memories = select(MemoryCard.memory_id).where(owner(MemoryCard))
    users = select(User.user_id).where(owner(User))
    try:
        remove(AuthRefreshSession, AuthRefreshSession.user_id.in_(users))
        remove(AgentRunWorker, AgentRunWorker.run_id.in_(runs))
        remove(AgentRunEvent, AgentRunEvent.run_id.in_(runs))
        for model in (AgentStep, SubAgentJob, ProactiveDelivery, ProactiveSource, AgentRun):
            remove(model, owner(model))
        if whole_team:
            for model in (AgentAppVersion, AgentApp, Incident, PeerAgentConfig, ProactiveEventLog):
                remove(model, model.team_id == team_id)
        remove(Conclusion, owner(Conclusion))
        remove(AnswerFavorite, owner(AnswerFavorite))
        remove(MemoryCardEmbedding, MemoryCardEmbedding.team_id == team_id, MemoryCardEmbedding.memory_id.in_(memories))
        remove(MemoryCard, owner(MemoryCard))
        for model in (ChunkEmbedding, DocumentChunk):
            remove(model, model.team_id == team_id, model.document_id.in_(document_ids))
        remove(Document, *documents)
        for model in (ChatHistory, Conversation, LLMModelConfig, EmbeddingModelConfig):
            remove(model, owner(model))
        remove(ProjectSpace, *spaces)
        remove(User, owner(User))
        if whole_team:
            remove(Team, Team.team_id == team_id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DomainValidationError("仍有其他记录引用该工作区，已保留原有数据。") from exc
