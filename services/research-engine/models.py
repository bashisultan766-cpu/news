"""Pydantic request contracts for the research engine."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


class SearchRequest(BaseModel):
    query: str | None = Field(default=None, max_length=300)
    category: str = Field(default="global", max_length=60)
    region: str | None = Field(default=None, max_length=12)
    language: str | None = Field(default=None, max_length=8)
    limit: int = Field(default=5, ge=1, le=25)
    fresh: bool = False
    # "category_desk" merges static category feeds; "custom" never does.
    mode: str | None = Field(default=None, max_length=20)
    subQueries: list[str] = Field(default_factory=list, max_length=4)
    excludeUrls: list[str] = Field(default_factory=list, max_length=500)
    # Timeframe hint from the LLM refiner: "1h" | "24h" | "7d" | "30d" | "any".
    # Progressive time expansion always widens to fill `limit`; never a hard cutoff.
    timeframe: str | None = Field(default=None, max_length=8)

    @field_validator("region")
    @classmethod
    def valid_region(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if len(cleaned) != 5 or cleaned[2] != "-":
            raise ValueError("region must use the ddgs form 'us-en'")
        return cleaned

    @field_validator("language")
    @classmethod
    def valid_language(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if not cleaned.isalpha() or len(cleaned) > 5:
            raise ValueError("language must be a short ISO code")
        return cleaned


class ScrapeRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    include_images: bool = True
    max_images: int = Field(default=12, ge=0, le=30)
    title_hint: str | None = Field(default=None, max_length=300)


class ResearchSearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=300)
    region: str = Field(default="wt-wt", max_length=12)
    language: str = Field(default="en", max_length=8)
    limit: int = Field(default=10, ge=1, le=20)
    fresh: bool = False

    @field_validator("region")
    @classmethod
    def valid_research_region(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if len(cleaned) != 5 or cleaned[2] != "-":
            raise ValueError("region must use the ddgs form 'us-en'")
        return cleaned

    @field_validator("language")
    @classmethod
    def valid_research_language(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned.isalpha() or len(cleaned) > 5:
            raise ValueError("language must be a short ISO code")
        return cleaned


class ResearchReadRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    max_chars: int = Field(default=24_000, ge=1_000, le=60_000)
    fresh: bool = False
