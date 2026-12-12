import { ArrowDownRight, ArrowRight, BookOpen, FlaskConical, GitBranch, History, Table2 } from 'lucide-react';
import { Glyph, Logo } from './Glyph';

type PublicPage = '/' | '/docs' | '/about';

function PublicNav({ path }: { path: PublicPage }) {
  return <header className="public-nav">
    <a className="brand-link" data-route href="/" aria-label="На главную"><Logo/></a>
    <nav aria-label="Навигация">
      <a data-route href="/docs" aria-current={path === '/docs' ? 'page' : undefined}>Документация</a>
      <a data-route href="/about" aria-current={path === '/about' ? 'page' : undefined}>О нас</a>
      <a className="public-button small-button" data-route href="/editor">Редактор <ArrowRight size={16}/></a>
    </nav>
  </header>;
}

function HomePage() {
  return <>
    <section className="public-hero">
      <div className="hero-copy">
        <h1>ML-эксперименты<br/><em>на одном холсте</em></h1>
        <p>Соединяйте датасеты, разбиения и модели. Проверяйте план испытаний и сравнивайте результаты разных запусков.</p>
        <div className="hero-links">
          <a className="public-button" data-route href="/editor">Открыть редактор <ArrowRight size={18}/></a>
          <a className="text-link" href="#examples">Посмотреть примеры <ArrowDownRight size={17}/></a>
        </div>
      </div>
      <div className="hero-graph retro-surface" aria-hidden="true">
        <div className="hero-graph-inner">
          <div className="hero-pipeline">
            <div><Glyph kind="dataset"/><span>Датасет</span></div>
            <div><Glyph kind="split"/><span>Разбиение</span></div>
            <div><Glyph kind="train"/><span>Обучение</span></div>
            <div><Glyph kind="table"/><span>Таблица</span></div>
          </div>
          <div className="hero-trials"><span>5 фолдов</span><b>×</b><span>2 модели</span><b>=</b><span>10 испытаний</span></div>
        </div>
      </div>
    </section>
    <section className="public-section" id="examples">
      <h2>Начните с готовой схемы</h2>
      <div className="example-links">
        <a data-route href="/editor?example=classification"><FlaskConical/><div><strong>Бинарная классификация</strong>
          <p>Сравните Logistic Regression и Random Forest на пяти фолдах Breast Cancer.</p></div><ArrowRight/></a>
        <a data-route href="/editor?example=dataset"><Table2/><div><strong>Просмотр датасета</strong>
          <p>Подключите источник к таблице и посмотрите, как устроен вывод данных.</p></div><ArrowRight/></a>
      </div>
    </section>
    <section className="public-section features" aria-label="Возможности редактора">
      <article><GitBranch/><h3>Граф с типизированными портами</h3><p>Настраивайте блоки и соединяйте совместимые входы и выходы.</p></article>
      <article><History/><h3>История запусков</h3><p>Открывайте метрики и журналы рядом. Возвращайте схему любого сохранённого запуска.</p></article>
      <article><BookOpen/><h3>Схемы в JSON</h3><p>Сохраняйте структуру, параметры и раскладку, чтобы продолжить работу позже.</p></article>
    </section>
  </>;
}

function DocsPage() {
  return <article className="public-article">
    <h1>Документация</h1>
    <ol className="doc-steps">
      <li><strong>Добавьте блоки.</strong> В каталоге выберите назначение и реализацию. Например, в «Классических ML-моделях» доступны Logistic Regression, Random Forest и K-Nearest Neighbors.</li>
      <li><strong>Соедините порты.</strong> При перетаскивании линии подсвечиваются совместимые блоки и порты. Коллекционные входы принимают несколько источников.</li>
      <li><strong>Подготовьте данные.</strong> Добавьте нужные преобразования перед обучением. «Таблица» показывает данные и передаёт их дальше. «Выбор цели» после неё может заменить ранее выбранный столбец.</li>
      <li><strong>Выберите границы.</strong> Стрелка у кнопки «Запустить» открывает параметры. Для первого запуска оставьте автоматический старт. Позже можно начать с любого блока, если его входы сохранились в последнем запуске схемы. Финиш выполняется, следующие блоки пропускаются.</li>
      <li><strong>Проверьте план.</strong> «Проверить» покажет ошибки, число новых испытаний и блоки, которые получат данные из прошлого запуска.</li>
      <li><strong>Продолжите после ошибки.</strong> Красная метка указывает на сбой. Исправьте причину и включите «Запуск с точки останова». Прерванный блок выполнится заново, сохранённые результаты отмечены синим значком истории.</li>
      <li><strong>Сохраните версию.</strong> Изменения автоматически попадают в «Локальные схемы». Команда «Сохранить версию схемы» и запуск фиксируют текущее состояние. Для возврата к нему выберите «Версии» рядом с названием проекта.</li>
      <li><strong>Сравните запуски.</strong> В истории выберите «Текущая схема» и нужную версию. Отметьте запуски и нажмите «Открыть выбранные». В каждом окне доступны метрики, журнал и исходная схема.</li>
    </ol>
    <p>Бэкенд выполняет предобработку, обучение и расчёт метрик. Схемы и записи запусков хранятся в локальной базе. Опубликованные схемы доступны через облачное хранилище.</p>
    <a className="public-button" data-route href="/editor">Перейти в редактор <ArrowRight size={18}/></a>
  </article>;
}

function AboutPage() {
  return <article className="public-article">
    <h1>О NotEnoughFeatures</h1>
    <p>NotEnoughFeatures — учебный проект визуальной среды для ML-экспериментов. Граф показывает, какие данные попадают в обучение, какие модели сравниваются и откуда берутся метрики.</p>
    <p>Первый сценарий проекта — бинарная классификация. Параметры, связи и расположение блоков сохраняются в схеме, а каждый запуск получает свой снимок графа для сравнения и повторного просмотра.</p>
    <a className="public-button" data-route href="/editor">Открыть редактор <ArrowRight size={18}/></a>
  </article>;
}

export function PublicPages({ path }: { path: PublicPage }) {
  return <div className="public-site">
    <PublicNav path={path}/>
    <main>
      {path === '/docs' ? <DocsPage/> : path === '/about' ? <AboutPage/> : <HomePage/>}
    </main>
    <footer><span>NotEnoughFeatures</span><a data-route href="/docs">Документация</a><a data-route href="/about">О нас</a></footer>
  </div>;
}
