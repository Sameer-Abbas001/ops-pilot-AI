import { render, screen } from "@testing-library/react";
import { getRuntimeSettings } from "../lib/apis";
import SettingsPage from "../settings/page";

jest.mock("../lib/apis", () => ({ getRuntimeSettings: jest.fn() }));
jest.mock("../components/NavBar", () => () => null);
jest.mock("../components/PageFooter", () => () => null);

it("shows the Bonsai model and its llama.cpp runtime", async () => {
  jest.mocked(getRuntimeSettings).mockResolvedValue({
    llm_provider: "llama.cpp",
    llm_model: "bonsai-2.5-27b",
    runtime_integration_settings: false,
    github_token_set: false,
    terraform_token_set: false,
  });

  render(<SettingsPage />);

  expect(await screen.findByText("Active model — bonsai-2.5-27b")).toBeInTheDocument();
  expect(screen.getByText("Runtime — llama.cpp")).toBeInTheDocument();
});
