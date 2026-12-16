/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Cấm phụ thuộc vòng (circular dependency) trong toàn bộ workspace.',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'no-cross-module-internal-import',
      severity: 'error',
      comment:
        'Modular Monolith Boundary: Một module trong libs/modules/<A> chỉ được phép import libs/modules/<B>/contracts/**, cấm import nội bộ (domain, application, infrastructure, api) của module khác.',
      from: {
        path: '^libs/modules/([^/]+)/',
      },
      to: {
        path: '^libs/modules/([^/]+)/(?!contracts/)',
        pathNot: '^libs/modules/$1/',
      },
    },
    {
      name: 'no-domain-to-outer-layers',
      severity: 'error',
      comment:
        'Clean Architecture: Lớp domain không được phụ thuộc vào application, infrastructure hoặc api.',
      from: {
        path: '^libs/modules/([^/]+)/domain/',
      },
      to: {
        path: '^libs/modules/[^/]+/(application|infrastructure|api)/',
      },
    },
    {
      name: 'no-building-blocks-to-modules',
      severity: 'error',
      comment: 'Shared kernel libs/building-blocks không được phụ thuộc vào bất kỳ module nghiệp vụ nào.',
      from: {
        path: '^libs/building-blocks/',
      },
      to: {
        path: '^(libs/modules/|apps/)',
      },
    },
    {
      name: 'no-web-client-to-backend',
      severity: 'error',
      comment: 'Frontend apps/web-client không được import mã nguồn Backend.',
      from: {
        path: '^apps/web-client/',
      },
      to: {
        path: '^(apps/api-monolith/|libs/modules/[^/]+/(domain|application|infrastructure|api)/)',
      },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: '(node_modules|dist)',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.base.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
    reporterOptions: {
      text: {
        highlightFocused: true,
      },
    },
  },
};
