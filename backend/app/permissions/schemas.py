from pydantic import BaseModel


class PermissionUpdateRequest(BaseModel):
    can_write: bool | None = None
    can_highlight: bool | None = None
