"use client";

/** Shared toast vocabulary used by the workspace UI primitives. */

export type ToastTone = "ok" | "info" | "error";
export type ToastItem = { id: number; text: string; tone: ToastTone };
