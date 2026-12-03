{
  description = "Google Antigravity 2 Linux package with New Window desktop action, Window menu button, and tray entry";

  inputs = {
    llm-agents.url = "github:numtide/llm-agents.nix";
    nixpkgs.follows = "llm-agents/nixpkgs";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      llm-agents,
      nixpkgs,
      flake-utils,
    }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
    in
    flake-utils.lib.eachSystem supportedSystems (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        patchLib = import ./nix/patch-antigravity.nix {
          inherit pkgs;
          defaultBasePackage = llm-agents.packages.${system}.antigravity-hub;
          repoRoot = self;
        };

        google-antigravity = patchLib.patch { };
        google-antigravity-strict = patchLib.patch { strictPatches = true; };
      in
      {
        packages = {
          default = google-antigravity;
          inherit google-antigravity;
        };

        checks = {
          unit-tests = pkgs.runCommand "antigravity-new-window-unit-tests" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            cp -r ${self}/* .
            node --test tests/*.test.mjs
            touch "$out"
          '';

          verify = pkgs.runCommand "verify-antigravity-new-window" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            node ${self}/scripts/verify-patch-report.mjs \
              --strict \
              --desktop "${google-antigravity-strict}/share/applications/antigravity-hub.desktop" \
              "${google-antigravity-strict}/share/antigravity-new-window/patch-report.json"
            touch "$out"
          '';
        };

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            nodejs
            asar
            jq
            gh
          ];
        };
      }
    )
    // {
      overlays.default =
        final: prev:
        let
          patchLib = import ./nix/patch-antigravity.nix {
            pkgs = final;
            defaultBasePackage = llm-agents.packages.${final.stdenv.hostPlatform.system}.antigravity-hub;
            repoRoot = self;
          };
        in
        {
          google-antigravity = patchLib.patch { };
          antigravityNewWindowLib = patchLib;
        };
    };
}
