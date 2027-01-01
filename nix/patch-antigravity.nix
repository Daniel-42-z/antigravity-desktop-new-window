{
  pkgs,
  defaultBasePackage,
  repoRoot,
}:
let
  lib = pkgs.lib;
  patchScriptsDir = "${repoRoot}/scripts";

  mkPatchFlags =
    {
      enableDesktopAction ? true,
      enableTrayNewWindow ? true,
      enableWindowMenuButton ? true,
      strictPatches ? false,
    }:
    lib.concatStringsSep " " (
      [
        "--enable-desktop-action=${lib.boolToString enableDesktopAction}"
        "--enable-tray=${lib.boolToString enableTrayNewWindow}"
        "--enable-window-menu=${lib.boolToString enableWindowMenuButton}"
      ]
      ++ lib.optional strictPatches "--strict"
    );

  renderDesktopSnippet = ''
    appsDir="$out/share/applications"
    shopt -s nullglob
    desktopFiles=("$appsDir"/*.desktop)
    shopt -u nullglob
    if [ "''${#desktopFiles[@]}" -eq 0 ]; then
      echo "ERROR: expected at least one .desktop file in $appsDir after copyDesktopItems" >&2
      exit 1
    fi
    for desktopFile in "''${desktopFiles[@]}"; do
      if [ -L "$desktopFile" ]; then
        cp --remove-destination "$(readlink -f "$desktopFile")" "$desktopFile"
      fi
      chmod u+w "$desktopFile"
      ${pkgs.nodejs}/bin/node ${patchScriptsDir}/render-desktop-actions.mjs \
        --report "$reportFile" \
        --input "$desktopFile" \
        --output "$desktopFile.tmp"
      mv "$desktopFile.tmp" "$desktopFile"
    done
  '';
in
{
  patch =
    {
      basePackage ? defaultBasePackage,
      enableDesktopAction ? true,
      enableTrayNewWindow ? true,
      enableWindowMenuButton ? true,
      strictPatches ? false,
    }:
    let
      flags = mkPatchFlags {
        inherit
          enableDesktopAction
          enableTrayNewWindow
          enableWindowMenuButton
          strictPatches
          ;
      };
    in
    basePackage.overrideAttrs (old: {
      nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [
        pkgs.nodejs
      ];

      postPatch = (old.postPatch or "") + ''
        if [ -f "resources/app.asar" ]; then
          ${pkgs.asar}/bin/asar extract "resources/app.asar" "__agy_asar_tmp"
          ${pkgs.nodejs}/bin/node ${patchScriptsDir}/patch-asar.mjs \
            --extracted-dir "__agy_asar_tmp" \
            --report "$TMPDIR/__agy_patch_report.json" \
            ${flags}
          rm -f "resources/app.asar"
          ${pkgs.asar}/bin/asar pack "__agy_asar_tmp" "resources/app.asar"
          rm -rf "__agy_asar_tmp"
        else
          echo "ERROR: expected resources/app.asar in Antigravity package" >&2
          exit 1
        fi
      '';

      postInstall = (old.postInstall or "") + ''
        install -Dm644 "$TMPDIR/__agy_patch_report.json" "$out/share/antigravity-new-window/patch-report.json"
      '';

      postFixup = (old.postFixup or "") + ''
        reportFile="$out/share/antigravity-new-window/patch-report.json"
        ${renderDesktopSnippet}
      '';
    });
}
