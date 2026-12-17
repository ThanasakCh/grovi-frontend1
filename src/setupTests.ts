// Jest setup (package.json "setupFilesAfterEnv"). jsdom lacks TextEncoder/TextDecoder, which react-router needs.
import "@testing-library/jest-dom";
import { TextDecoder, TextEncoder } from "util";

Object.assign(globalThis, { TextEncoder, TextDecoder });
