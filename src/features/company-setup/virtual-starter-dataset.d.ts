declare module 'virtual:starter-dataset' {
  export function readStarterDataset():
    import('@bg/domain/catalog/starter/version').StarterDataset | null;
}
