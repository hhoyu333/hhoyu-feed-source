// Ambient declarations for @kitware/vtk.js submodules that ship no .d.ts.
// Without these, strict-mode TypeScript reports implicit-any on the imports.
// (These same modules are also imported by VtkNativeMeshExtractor.ts.)
declare module '@kitware/vtk.js/Filters/General/ImageMarchingCubes';
declare module '@kitware/vtk.js/Filters/General/WindowedSincPolyDataFilter';
declare module '@kitware/vtk.js/IO/Geometry/STLReader';
