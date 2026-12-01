@echo off
rem Installs clangd on Windows. The C++ language server that gives editors completion, errors as you type and navigation
rem (VS Code's clangd extension, Qt Creator, Neovim, Emacs and others). It reads the compile_commands.json in each of the
rem project's build folders, so it sees the code the way the build compiles it, MSVC's flags included. Optional, but
rem recommended. Roux's Setup tab runs it from its clangd row; it can be run by hand as well. Running it again does nothing
rem once clangd is there:
rem
rem   InstallClangd.cmd
rem
rem clangd comes with LLVM, which winget installs into %ProgramFiles%\LLVM. Visual Studio's "C++ Clang tools" component
rem has a clangd too, but an older one, and only Visual Studio's own prompt finds it
setlocal
set "LLVM_CLANGD=%ProgramFiles%\LLVM\bin\clangd.exe"
set "CLANGD="
for /f "delims=" %%c in ('where clangd 2^>nul') do if not defined CLANGD set "CLANGD=%%c"
if not defined CLANGD if exist "%LLVM_CLANGD%" set "CLANGD=%LLVM_CLANGD%"

if defined CLANGD goto found

echo Installing LLVM, which has clangd...
winget install --id LLVM.LLVM --exact --accept-source-agreements --accept-package-agreements || exit /b 1

if not exist "%LLVM_CLANGD%" goto missing

set "CLANGD=%LLVM_CLANGD%"
echo clangd: %CLANGD%
where clangd >nul 2>&1 || echo Note: LLVM's bin folder isn't on the PATH. Add %ProgramFiles%\LLVM\bin to it, or point the editor at %CLANGD% (VS Code: clangd.path).
echo In VS Code, the clangd extension (llvm-vs-code-extensions.vscode-clangd) uses it.
exit /b 0

:found
echo clangd is there already: %CLANGD%
exit /b 0

:missing
echo clangd still isn't there. Install LLVM from https://github.com/llvm/llvm-project/releases and run this again.
exit /b 1
